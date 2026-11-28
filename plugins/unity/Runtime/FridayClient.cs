using System;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

namespace Friday
{
    /// <summary>Connection settings. Create via Assets > Create > Friday > Settings (kept out of source control: add to .gitignore).</summary>
    [CreateAssetMenu(menuName = "Friday/Settings", fileName = "FridaySettings")]
    public class FridaySettings : ScriptableObject
    {
        public string url = "http://localhost:3000";
        [Tooltip("Personal access token from Friday > Settings > Claude & API")] public string token = "";
        public string projectId = "";
        public string buildVersion = "0.1.0";
        public bool autoReportExceptions = false;
        public int maxLogLines = 300;
    }

    /// <summary>Small JSON-over-HTTP client for the Friday REST API (works in editor and player).</summary>
    public static class FridayClient
    {
        public static IEnumerator Post(FridaySettings s, string path, string json, Action<long, string> done)
        {
            var req = new UnityWebRequest(s.url.TrimEnd('/') + path, "POST")
            {
                uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json)),
                downloadHandler = new DownloadHandlerBuffer()
            };
            req.SetRequestHeader("Content-Type", "application/json");
            req.SetRequestHeader("Authorization", "Bearer " + s.token);
            yield return req.SendWebRequest();
            done?.Invoke(req.responseCode, req.downloadHandler.text);
        }

        public static IEnumerator Get(FridaySettings s, string path, Action<long, string> done)
        {
            var req = UnityWebRequest.Get(s.url.TrimEnd('/') + path);
            req.SetRequestHeader("Authorization", "Bearer " + s.token);
            yield return req.SendWebRequest();
            done?.Invoke(req.responseCode, req.downloadHandler.text);
        }

        public static string Esc(string v) => v == null ? "" : v.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n").Replace("\r", "").Replace("\t", "\\t");
    }

    [Serializable] class BugPayload
    {
        public string title, description, severity, engine, platform, buildVersion, scene, log, screenshotBase64;
    }

    /// <summary>
    /// Add to a bootstrap scene object. Collects Debug.Log output and sends a bug report (log + screenshot + scene + platform)
    /// to Friday. Call <see cref="Report"/> from your in-game "Report a bug" button, or press F8.
    /// </summary>
    public class FridayBugReporter : MonoBehaviour
    {
        public FridaySettings settings;
        public KeyCode hotkey = KeyCode.F8;
        readonly Queue<string> _log = new Queue<string>();

        void OnEnable() => Application.logMessageReceived += OnLog;
        void OnDisable() => Application.logMessageReceived -= OnLog;

        void OnLog(string msg, string stack, LogType type)
        {
            _log.Enqueue($"[{DateTime.Now:HH:mm:ss}] {type}: {msg}" + (type == LogType.Exception ? "\n" + stack : ""));
            while (_log.Count > (settings ? settings.maxLogLines : 300)) _log.Dequeue();
            if (settings && settings.autoReportExceptions && type == LogType.Exception) Report("Exception: " + msg, stack, "high");
        }

        void Update() { if (Input.GetKeyDown(hotkey)) Report("Player-reported bug", "Reported with " + hotkey, "medium"); }

        public void Report(string title, string description = "", string severity = "medium") => StartCoroutine(ReportRoutine(title, description, severity));

        IEnumerator ReportRoutine(string title, string description, string severity)
        {
            if (settings == null || string.IsNullOrEmpty(settings.projectId)) { Debug.LogWarning("[Friday] Assign FridaySettings with a projectId."); yield break; }
            yield return new WaitForEndOfFrame();
            var tex = ScreenCapture.CaptureScreenshotAsTexture();
            string b64 = null;
            if (tex != null) { b64 = Convert.ToBase64String(tex.EncodeToPNG()); Destroy(tex); }
            var p = new BugPayload
            {
                title = title, description = description, severity = severity, engine = "Unity " + Application.unityVersion,
                platform = Application.platform.ToString(), buildVersion = settings.buildVersion,
                scene = UnityEngine.SceneManagement.SceneManager.GetActiveScene().name, log = string.Join("\n", _log), screenshotBase64 = b64
            };
            yield return FridayClient.Post(settings, $"/api/projects/{settings.projectId}/bug-report", JsonUtility.ToJson(p), (code, body) =>
            {
                if (code == 201) Debug.Log("[Friday] Bug reported."); else Debug.LogWarning($"[Friday] Report failed ({code}): {body}");
            });
        }
    }
}
