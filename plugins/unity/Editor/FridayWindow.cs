using System;
using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;
using UnityEngine.Networking;

namespace Friday.Editor
{
    /// <summary>Window > Friday: list tasks, create tasks/bugs (with Console errors attached), open in browser.</summary>
    public class FridayWindow : EditorWindow
    {
        [Serializable] class IssueRow { public string id, key, title, status, priority, difficulty; }
        [Serializable] class IssueList { public IssueRow[] issues; }

        FridaySettings _settings; Vector2 _scroll; List<IssueRow> _rows = new List<IssueRow>();
        string _newTitle = "", _newDesc = "", _status = "Not loaded";

        [MenuItem("Window/Friday")] static void Open() => GetWindow<FridayWindow>("Friday");

        void OnEnable()
        {
            var guid = AssetDatabase.FindAssets("t:FridaySettings").FirstOrDefault();
            if (guid != null) _settings = AssetDatabase.LoadAssetAtPath<FridaySettings>(AssetDatabase.GUIDToAssetPath(guid));
        }

        void OnGUI()
        {
            _settings = (FridaySettings)EditorGUILayout.ObjectField("Settings", _settings, typeof(FridaySettings), false);
            if (_settings == null)
            {
                EditorGUILayout.HelpBox("Create one via Assets > Create > Friday > Settings and fill in URL, token and project id.", MessageType.Info);
                return;
            }
            EditorGUILayout.BeginHorizontal();
            if (GUILayout.Button("Refresh tasks")) Refresh();
            if (GUILayout.Button("Open Friday")) Application.OpenURL(_settings.url);
            EditorGUILayout.EndHorizontal();
            EditorGUILayout.LabelField(_status, EditorStyles.miniLabel);

            _scroll = EditorGUILayout.BeginScrollView(_scroll, GUILayout.MinHeight(160));
            foreach (var r in _rows)
            {
                EditorGUILayout.BeginHorizontal("box");
                EditorGUILayout.LabelField(r.key, GUILayout.Width(80));
                EditorGUILayout.LabelField(r.title);
                EditorGUILayout.LabelField(r.status, GUILayout.Width(90));
                if (GUILayout.Button("Open", GUILayout.Width(50))) Application.OpenURL($"{_settings.url.TrimEnd('/')}/#/issue/{r.id}");
                EditorGUILayout.EndHorizontal();
            }
            EditorGUILayout.EndScrollView();

            EditorGUILayout.Space();
            EditorGUILayout.LabelField("Create", EditorStyles.boldLabel);
            _newTitle = EditorGUILayout.TextField("Title", _newTitle);
            _newDesc = EditorGUILayout.TextArea(_newDesc, GUILayout.MinHeight(50));
            EditorGUILayout.BeginHorizontal();
            if (GUILayout.Button("Create task")) Create(false);
            if (GUILayout.Button("Report bug (+ screenshot)")) Create(true);
            EditorGUILayout.EndHorizontal();
        }

        void Refresh()
        {
            _status = "Loading…";
            var req = UnityWebRequest.Get($"{_settings.url.TrimEnd('/')}/api/projects/{_settings.projectId}/issues?limit=50&sort=updated&dir=desc");
            req.SetRequestHeader("Authorization", "Bearer " + _settings.token);
            req.SendWebRequest().completed += _ =>
            {
                if (req.result != UnityWebRequest.Result.Success) { _status = $"Error {req.responseCode}: {req.error}"; }
                else { _rows = JsonUtility.FromJson<IssueList>(req.downloadHandler.text).issues.ToList(); _status = $"{_rows.Count} tasks"; }
                Repaint();
            };
        }

        void Create(bool bug)
        {
            if (string.IsNullOrWhiteSpace(_newTitle)) { _status = "Title required"; return; }
            string json;
            if (bug)
            {
                var tex = ScreenCapture.CaptureScreenshotAsTexture();
                var b64 = tex ? Convert.ToBase64String(tex.EncodeToPNG()) : "";
                json = $"{{\"title\":\"{FridayClient.Esc(_newTitle)}\",\"description\":\"{FridayClient.Esc(_newDesc)}\",\"engine\":\"Unity {Application.unityVersion}\",\"platform\":\"Editor\",\"scene\":\"{FridayClient.Esc(UnityEngine.SceneManagement.SceneManager.GetActiveScene().name)}\",\"buildVersion\":\"{FridayClient.Esc(_settings.buildVersion)}\",\"screenshotBase64\":\"{b64}\"}}";
                var req = new UnityWebRequest($"{_settings.url.TrimEnd('/')}/api/projects/{_settings.projectId}/bug-report", "POST") { uploadHandler = new UploadHandlerRaw(System.Text.Encoding.UTF8.GetBytes(json)), downloadHandler = new DownloadHandlerBuffer() };
                Send(req);
            }
            else
            {
                json = $"{{\"title\":\"{FridayClient.Esc(_newTitle)}\",\"description\":\"{FridayClient.Esc(_newDesc)}\"}}";
                var req = new UnityWebRequest($"{_settings.url.TrimEnd('/')}/api/projects/{_settings.projectId}/issues", "POST") { uploadHandler = new UploadHandlerRaw(System.Text.Encoding.UTF8.GetBytes(json)), downloadHandler = new DownloadHandlerBuffer() };
                Send(req);
            }
        }

        void Send(UnityWebRequest req)
        {
            req.SetRequestHeader("Content-Type", "application/json");
            req.SetRequestHeader("Authorization", "Bearer " + _settings.token);
            req.SendWebRequest().completed += _ =>
            {
                _status = req.responseCode == 201 ? "Created ✔" : $"Failed {req.responseCode}: {req.downloadHandler.text}";
                if (req.responseCode == 201) { _newTitle = ""; _newDesc = ""; Refresh(); }
                Repaint();
            };
        }
    }

    /// <summary>After every build, post the result (success/failure, size, duration) to Friday. Failed builds notify admins.</summary>
    public class FridayBuildHook : IPostprocessBuildWithReport
    {
        public int callbackOrder => 999;
        public void OnPostprocessBuild(BuildReport report)
        {
            var guid = AssetDatabase.FindAssets("t:FridaySettings").FirstOrDefault();
            if (guid == null) return;
            var s = AssetDatabase.LoadAssetAtPath<FridaySettings>(AssetDatabase.GUIDToAssetPath(guid));
            if (s == null || string.IsNullOrEmpty(s.projectId)) return;
            var ok = report.summary.result == BuildResult.Succeeded;
            var json = $"{{\"version\":\"{FridayClient.Esc(s.buildVersion)}\",\"platform\":\"{report.summary.platform}\",\"engine\":\"unity\",\"status\":\"{(ok ? "passed" : "failed")}\",\"notes\":\"{report.summary.totalErrors} errors, {report.summary.totalWarnings} warnings, {report.summary.totalSize / 1048576} MB, {report.summary.totalTime.TotalSeconds:F0}s\",\"createIssue\":{(ok ? "false" : "true")}}}";
            var req = new UnityWebRequest($"{s.url.TrimEnd('/')}/api/projects/{s.projectId}/builds", "POST") { uploadHandler = new UploadHandlerRaw(System.Text.Encoding.UTF8.GetBytes(json)), downloadHandler = new DownloadHandlerBuffer() };
            req.SetRequestHeader("Content-Type", "application/json");
            req.SetRequestHeader("Authorization", "Bearer " + s.token);
            req.SendWebRequest();
        }
    }
}
