#!/usr/bin/env python3
"""Friday boards for Claude, any MCP client, or your own scripts. Standard library only (Python 3.9+).

Whiteboards, flowcharts, storyboards, mind maps and level flows: sticky notes, shapes, frames, images, connectors.

Settings (environment):
  FRIDAY_URL    default http://localhost:3023
  FRIDAY_TOKEN  personal access token (Friday > Settings > Claude & API)

As an MCP server (stdio):   python friday_boards.py --mcp
From a terminal:            python friday_boards.py --list
                            python friday_boards.py list_workspaces
                            python friday_boards.py create_board '{"workspaceId":"...","name":"Ideas","template":"brainstorm"}'
As a library:               from friday_boards import Friday
"""
import json
import mimetypes
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

IMAGE_MAGIC = {".png": b"\x89PNG", ".jpg": b"\xff\xd8\xff", ".jpeg": b"\xff\xd8\xff", ".gif": b"GIF8", ".webp": b"RIFF"}
COLORS = {"yellow": "#fde68a", "red": "#fca5a5", "green": "#a7f3d0", "blue": "#bfdbfe", "purple": "#ddd6fe", "pink": "#fbcfe8"}


class Friday:
    def __init__(self, url=None, token=None):
        self.url = (url or os.environ.get("FRIDAY_URL") or "http://localhost:3023").rstrip("/")
        self.token = token or os.environ.get("FRIDAY_TOKEN") or ""

    def call(self, method, path, body=None, content_type="application/json"):
        if not self.token:
            raise RuntimeError("Set FRIDAY_TOKEN (Friday > Settings > Claude & API)")
        data = body if isinstance(body, bytes) else None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.url + path, data=data, method=method,
                                     headers={"Authorization": "Bearer " + self.token, "Content-Type": content_type, "User-Agent": "friday-boards"})
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                return json.loads(res.read() or b"{}")
        except urllib.error.HTTPError as err:
            try:
                message = json.loads(err.read()).get("error", err.reason)
            except ValueError:
                message = err.reason
            raise RuntimeError("Friday %s: %s" % (err.code, message)) from None
        except urllib.error.URLError as err:
            raise RuntimeError("Cannot reach Friday at %s (%s)" % (self.url, err.reason)) from None

    # ---- boards ----
    def list_workspaces(self):
        return self.call("GET", "/api/workspaces")["workspaces"]

    def list_templates(self):
        return self.call("GET", "/api/boards/templates")["byKind"]

    def list_boards(self, workspaceId, kind=None):
        query = "?kind=" + urllib.parse.quote(kind) if kind else ""
        return self.call("GET", "/api/workspaces/%s/boards%s" % (workspaceId, query))["boards"]

    def create_board(self, workspaceId, name, kind="whiteboard", template="blank", projectId=None):
        return self.call("POST", "/api/workspaces/%s/boards" % workspaceId,
                         {"name": name, "kind": kind, "template": template, "projectId": projectId})

    def get_board(self, boardId):
        return self.call("GET", "/api/boards/%s" % boardId)

    def add_item(self, boardId, kind, data):
        return self.call("POST", "/api/boards/%s/items" % boardId, {"kind": kind, "data": data})["item"]

    def add_note(self, boardId, text, x=0, y=0, color="yellow", w=160, h=120):
        return self.add_item(boardId, "sticky", {"text": text, "x": x, "y": y, "w": w, "h": h, "color": COLORS.get(color, color)})

    def add_shape(self, boardId, text, x=0, y=0, shape="rect", w=160, h=70):
        return self.add_item(boardId, "shape", {"text": text, "x": x, "y": y, "w": w, "h": h, "shape": shape})

    def add_text(self, boardId, text, x=0, y=0, size=22):
        return self.add_item(boardId, "text", {"text": text, "x": x, "y": y, "size": size, "w": 260})

    def add_frame(self, boardId, index, title, x=0, y=0, shot="Medium", camera="static", dialogue="", notes="", duration=3):
        return self.add_item(boardId, "frame", {"index": index, "title": title, "x": x, "y": y, "w": 260, "h": 200, "shot": shot,
                                                "camera": camera, "dialogue": dialogue, "notes": notes, "duration": duration})

    def connect(self, boardId, fromId, toId, label=""):
        return self.add_item(boardId, "connector", {"from": fromId, "to": toId, "label": label})

    def add_image(self, boardId, path, x=0, y=0, w=320, h=220, caption=""):
        # Only real image files: a model that was talked into "uploading" some other file gets an error instead.
        magic = IMAGE_MAGIC.get(os.path.splitext(path)[1].lower())
        if not magic:
            raise RuntimeError("Only png, jpg, gif or webp images can be added")
        with open(path, "rb") as handle:
            raw = handle.read()
        if not raw.startswith(magic):
            raise RuntimeError("That file is not a valid image")
        query = urllib.parse.urlencode({"entityType": "board", "entityId": boardId, "filename": os.path.basename(path)})
        attachment = self.call("POST", "/api/attachments?" + query, raw, mimetypes.guess_type(path)[0] or "image/png")["attachment"]
        return self.add_item(boardId, "image", {"url": attachment["url"], "x": x, "y": y, "w": w, "h": h, "text": caption})

    def build_board(self, boardId, nodes, edges=(), layout=None):
        """Add many items at once. nodes: [{key, kind?, text, x?, y?, shape?, color?}], edges: [{from, to, label?}] using keys."""
        ids = {}
        for n, node in enumerate(nodes):
            kind = node.get("kind", "sticky")
            x, y = node.get("x", (n % 4) * 220), node.get("y", (n // 4) * 160)
            if kind == "shape":
                item = self.add_shape(boardId, node.get("text", ""), x, y, node.get("shape", "rect"))
            elif kind == "frame":
                item = self.add_frame(boardId, n + 1, node.get("text", ""), x, y, notes=node.get("notes", ""))
            elif kind == "text":
                item = self.add_text(boardId, node.get("text", ""), x, y)
            else:
                item = self.add_note(boardId, node.get("text", ""), x, y, node.get("color", "yellow"))
            ids[node.get("key", str(n))] = item["id"]
        for edge in edges:
            if edge["from"] not in ids or edge["to"] not in ids:
                raise RuntimeError("Edge refers to an unknown key: %s -> %s" % (edge["from"], edge["to"]))
            self.connect(boardId, ids[edge["from"]], ids[edge["to"]], edge.get("label", ""))
        if layout:
            self.auto_layout(boardId, layout)
        return {"ids": ids, "nodes": len(nodes), "edges": len(edges)}

    def update_item(self, boardId, itemId, data):
        return self.call("PATCH", "/api/boards/%s/items/%s" % (boardId, itemId), {"data": data})["item"]

    def delete_item(self, boardId, itemId):
        return self.call("DELETE", "/api/boards/%s/items/%s" % (boardId, itemId))

    def auto_layout(self, boardId, direction="LR"):
        return self.call("POST", "/api/boards/%s/layout" % boardId, {"direction": direction})

    def board_to_tasks(self, boardId, projectId):
        return self.call("POST", "/api/boards/%s/to-tasks" % boardId, {"projectId": projectId})

    def open_in_app(self, boardId):
        return self.call("POST", "/api/ui/navigate", {"url": "/#/board/%s" % boardId, "message": "Board ready"})


S, N = {"type": "string"}, {"type": "number"}
A, O = {"type": "array", "items": {"type": "object"}}, {"type": "object"}
# name: (description, properties, required)
TOOLS = {
    "list_workspaces": ("List your Friday workspaces.", {}, []),
    "list_templates": ("Board templates available for each board kind.", {}, []),
    "list_boards": ("List boards in a workspace.", {"workspaceId": S, "kind": S}, ["workspaceId"]),
    "create_board": ("Create a board. kind: whiteboard|flowchart|storyboard|mindmap|levelflow. See list_templates.",
                     {"workspaceId": S, "name": S, "kind": S, "template": S, "projectId": S}, ["workspaceId", "name"]),
    "get_board": ("A board with all its items.", {"boardId": S}, ["boardId"]),
    "add_note": ("Add a sticky note. color: yellow|red|green|blue|purple|pink.", {"boardId": S, "text": S, "x": N, "y": N, "color": S, "w": N, "h": N}, ["boardId", "text"]),
    "add_shape": ("Add a flowchart node. shape: rect|round|ellipse|diamond.", {"boardId": S, "text": S, "x": N, "y": N, "shape": S, "w": N, "h": N}, ["boardId", "text"]),
    "add_text": ("Add a heading or free text.", {"boardId": S, "text": S, "x": N, "y": N, "size": N}, ["boardId", "text"]),
    "add_frame": ("Add a storyboard shot.", {"boardId": S, "index": N, "title": S, "x": N, "y": N, "shot": S, "camera": S, "dialogue": S, "notes": S, "duration": N}, ["boardId", "index", "title"]),
    "add_image": ("Put a local png/jpg/gif/webp on a board, with an optional caption.", {"boardId": S, "path": S, "x": N, "y": N, "w": N, "h": N, "caption": S}, ["boardId", "path"]),
    "connect": ("Draw a line between two items.", {"boardId": S, "fromId": S, "toId": S, "label": S}, ["boardId", "fromId", "toId"]),
    "build_board": ("Add many items and connectors at once. nodes: [{key,kind:sticky|shape|text|frame,text,x,y,shape,color}]; edges: [{from,to,label}] using keys; layout: LR or TB to auto-arrange.",
                    {"boardId": S, "nodes": A, "edges": A, "layout": S}, ["boardId", "nodes"]),
    "update_item": ("Change fields of an item (text, x, y, w, h, color ...).", {"boardId": S, "itemId": S, "data": O}, ["boardId", "itemId", "data"]),
    "delete_item": ("Delete an item and its connectors.", {"boardId": S, "itemId": S}, ["boardId", "itemId"]),
    "auto_layout": ("Auto-arrange a flowchart. direction LR or TB.", {"boardId": S, "direction": S}, ["boardId"]),
    "board_to_tasks": ("Turn notes, shapes and frames into tasks.", {"boardId": S, "projectId": S}, ["boardId", "projectId"]),
    "open_in_app": ("Show the board in the Friday window the user has open.", {"boardId": S}, ["boardId"]),
}


def run_tool(client, name, args):
    if name not in TOOLS:
        raise RuntimeError("Unknown tool: %s" % name)
    unknown = set(args) - set(TOOLS[name][1])
    if unknown:
        raise RuntimeError("Unknown argument: %s" % ", ".join(sorted(unknown)))
    return getattr(client, name)(**args)


def handle(client, msg):
    """One JSON-RPC message of the MCP stdio transport. Returns a reply, or None for notifications."""
    method, rid = msg.get("method"), msg.get("id")
    if rid is None:
        return None
    reply = {"jsonrpc": "2.0", "id": rid}
    if method == "initialize":
        reply["result"] = {"protocolVersion": msg.get("params", {}).get("protocolVersion", "2025-06-18"),
                           "capabilities": {"tools": {}}, "serverInfo": {"name": "friday-boards", "version": "0.1.0"}}
    elif method == "ping":
        reply["result"] = {}
    elif method == "tools/list":
        reply["result"] = {"tools": [{"name": "boards_" + k, "description": d, "inputSchema": {"type": "object", "properties": p, "required": r}}
                                     for k, (d, p, r) in TOOLS.items()]}
    elif method == "tools/call":
        params = msg.get("params", {})
        try:
            out = run_tool(client, params.get("name", "")[len("boards_"):], params.get("arguments") or {})
            reply["result"] = {"content": [{"type": "text", "text": json.dumps(out)}]}
        except Exception as err:  # reported to the model, never crashes the server
            reply["result"] = {"content": [{"type": "text", "text": str(err)}], "isError": True}
    else:
        reply["error"] = {"code": -32601, "message": "Method not found"}
    return reply


def main(argv):
    client = Friday()
    if argv == ["--mcp"]:
        sys.stdin.reconfigure(encoding="utf-8")
        for line in sys.stdin:
            try:
                reply = handle(client, json.loads(line))
            except ValueError:
                continue
            if reply:
                sys.stdout.write(json.dumps(reply) + "\n")
                sys.stdout.flush()
    elif argv == ["--list"]:
        for name, (description, props, _) in TOOLS.items():
            print("%-16s %s  {%s}" % (name, description, ", ".join(props)))
    elif argv and argv[0] in TOOLS:
        try:
            print(json.dumps(run_tool(client, argv[0], json.loads(argv[1]) if len(argv) > 1 else {}), indent=2))
        except (RuntimeError, ValueError, OSError) as err:
            sys.exit(str(err))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
