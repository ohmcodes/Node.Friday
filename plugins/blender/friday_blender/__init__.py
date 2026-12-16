bl_info = {
    "name": "Friday",
    "author": "ohmcodes",
    "version": (0, 1, 0),
    "blender": (3, 6, 0),
    "location": "3D Viewport > Sidebar > Friday",
    "description": "Link objects to Friday tasks, push asset pipeline stages, upload render previews, report bugs.",
    "category": "Development",
}

import base64
import json
import os
import tempfile
import urllib.error
import urllib.request

import bpy
from bpy.props import EnumProperty, StringProperty
from bpy.types import AddonPreferences, Operator, Panel

STAGES = [(s, s.replace("_", " ").title(), "") for s in
          ("concept", "modeling", "texturing", "rigging", "animation", "engine_import", "qa", "approved")]
KINDS = [(k, k.title(), "") for k in ("character", "environment", "prop", "vfx", "ui", "audio", "animation", "texture", "other")]


class FridayPrefs(AddonPreferences):
    bl_idname = __name__
    url: StringProperty(name="Friday URL", default="http://localhost:3023")
    token: StringProperty(name="Access token", subtype="PASSWORD")
    project_id: StringProperty(name="Project ID")

    def draw(self, context):
        col = self.layout.column()
        col.prop(self, "url")
        col.prop(self, "token")
        col.prop(self, "project_id")
        col.label(text="Create a token in Friday > Settings > Claude & API")


def _prefs(context):
    return context.preferences.addons[__name__].preferences


def _call(context, method, path, body=None, raw=None, content_type="application/json"):
    p = _prefs(context)
    url = p.url.rstrip("/") + path
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", "Bearer " + p.token)
    if data is not None:
        req.add_header("Content-Type", content_type)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            txt = r.read().decode()
            return json.loads(txt) if txt else {}
    except urllib.error.HTTPError as e:
        raise RuntimeError("Friday %s: %s" % (e.code, e.read().decode()[:200]))
    except urllib.error.URLError as e:
        raise RuntimeError("Cannot reach Friday: %s" % e.reason)


def _find_asset(context, name):
    pid = _prefs(context).project_id
    for a in _call(context, "GET", "/api/projects/%s/assets" % pid)["assets"]:
        if a["name"] == name:
            return a
    return None


class FridayProps(bpy.types.PropertyGroup):
    stage: EnumProperty(name="Stage", items=STAGES, default="modeling")
    kind: EnumProperty(name="Kind", items=KINDS, default="prop")
    issue_key: StringProperty(name="Task key", description="e.g. GAME-12")
    title: StringProperty(name="Title")


class FRIDAY_OT_push_asset(Operator):
    bl_idname = "friday.push_asset"
    bl_label = "Push asset status"
    bl_description = "Create or update the active object/collection in Friday's asset pipeline"

    def execute(self, context):
        pr = context.scene.friday
        obj = context.active_object
        name = obj.name if obj else os.path.splitext(os.path.basename(bpy.data.filepath or "untitled"))[0]
        meta = {"blend_file": bpy.data.filepath, "blender": bpy.app.version_string}
        if obj and obj.type == "MESH":
            meta["polycount"] = len(obj.data.polygons)
        try:
            a = _find_asset(context, name)
            if a:
                _call(context, "PATCH", "/api/assets/%s" % a["id"], {"stage": pr.stage, "kind": pr.kind, "meta": meta, "path": bpy.data.filepath})
            else:
                _call(context, "POST", "/api/projects/%s/assets" % _prefs(context).project_id, {"name": name, "kind": pr.kind, "stage": pr.stage, "meta": meta, "path": bpy.data.filepath})
        except RuntimeError as e:
            self.report({"ERROR"}, str(e))
            return {"CANCELLED"}
        if obj:
            obj["friday_stage"] = pr.stage
        self.report({"INFO"}, "%s -> %s" % (name, pr.stage))
        return {"FINISHED"}


class FRIDAY_OT_link_task(Operator):
    bl_idname = "friday.link_task"
    bl_label = "Link to task"
    bl_description = "Store a Friday task key on the active object (custom property friday_task)"

    def execute(self, context):
        pr = context.scene.friday
        if context.active_object and pr.issue_key:
            context.active_object["friday_task"] = pr.issue_key.strip().upper()
            return {"FINISHED"}
        self.report({"WARNING"}, "Select an object and enter a task key")
        return {"CANCELLED"}


class FRIDAY_OT_upload_render(Operator):
    bl_idname = "friday.upload_render"
    bl_label = "Upload viewport render to task"
    bl_description = "Render a quick OpenGL preview and attach it to the linked task"

    def execute(self, context):
        pr = context.scene.friday
        key = (context.active_object.get("friday_task") if context.active_object else None) or pr.issue_key
        if not key:
            self.report({"WARNING"}, "Link a task first")
            return {"CANCELLED"}
        path = os.path.join(tempfile.gettempdir(), "friday_preview.png")
        scene = context.scene
        old = (scene.render.filepath, scene.render.image_settings.file_format)
        try:
            scene.render.filepath = path
            scene.render.image_settings.file_format = "PNG"
            bpy.ops.render.opengl(write_still=True)
            issue = _call(context, "GET", "/api/issues/by-key/%s" % key)["issue"]
            with open(path, "rb") as f:
                _call(context, "POST", "/api/attachments?entityType=issue&entityId=%s&filename=%s" % (issue["id"], "blender-preview.png"), raw=f.read(), content_type="image/png")
        except Exception as e:
            self.report({"ERROR"}, str(e))
            return {"CANCELLED"}
        finally:
            scene.render.filepath, scene.render.image_settings.file_format = old
        self.report({"INFO"}, "Preview attached to %s" % key)
        return {"FINISHED"}


class FRIDAY_OT_report_bug(Operator):
    bl_idname = "friday.report_bug"
    bl_label = "Report bug"

    def execute(self, context):
        pr = context.scene.friday
        if not pr.title:
            self.report({"WARNING"}, "Enter a title")
            return {"CANCELLED"}
        try:
            _call(context, "POST", "/api/projects/%s/bug-report" % _prefs(context).project_id, {
                "title": pr.title, "engine": "Blender " + bpy.app.version_string, "platform": "Editor",
                "scene": context.scene.name, "description": "File: " + (bpy.data.filepath or "unsaved"),
            })
        except RuntimeError as e:
            self.report({"ERROR"}, str(e))
            return {"CANCELLED"}
        pr.title = ""
        self.report({"INFO"}, "Bug reported")
        return {"FINISHED"}


class FRIDAY_PT_panel(Panel):
    bl_label = "Friday"
    bl_idname = "FRIDAY_PT_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Friday"

    def draw(self, context):
        pr = context.scene.friday
        col = self.layout.column(align=True)
        col.label(text="Asset pipeline")
        col.prop(pr, "kind")
        col.prop(pr, "stage")
        col.operator("friday.push_asset", icon="EXPORT")
        col.separator()
        col.label(text="Task")
        col.prop(pr, "issue_key")
        col.operator("friday.link_task", icon="LINKED")
        col.operator("friday.upload_render", icon="RENDER_STILL")
        col.separator()
        col.label(text="Bug")
        col.prop(pr, "title")
        col.operator("friday.report_bug", icon="ERROR")


CLASSES = (FridayPrefs, FridayProps, FRIDAY_OT_push_asset, FRIDAY_OT_link_task, FRIDAY_OT_upload_render, FRIDAY_OT_report_bug, FRIDAY_PT_panel)


def register():
    for c in CLASSES:
        bpy.utils.register_class(c)
    bpy.types.Scene.friday = bpy.props.PointerProperty(type=FridayProps)


def unregister():
    del bpy.types.Scene.friday
    for c in reversed(CLASSES):
        bpy.utils.unregister_class(c)
