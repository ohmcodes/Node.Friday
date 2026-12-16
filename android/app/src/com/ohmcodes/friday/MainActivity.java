package com.ohmcodes.friday;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.text.InputType;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.Toast;

/** A thin shell around a Friday server: asks for its address once, then shows the web app. */
public class MainActivity extends Activity {
    private static final String DEFAULT_SERVER = "https://friday.ohmcodes.com";
    private static final int PICK_FILES = 1;
    private WebView web;
    private String server;
    private ValueCallback<Uri[]> pendingFiles;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (sameOrigin(request.getUrl())) return false;
                openOutside(request.getUrl());
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) unreachable(String.valueOf(error.getDescription()));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = callback;
                Intent pick = params.createIntent();
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(pick, PICK_FILES);
                } catch (ActivityNotFoundException e) {
                    pendingFiles = null;
                    return false;
                }
                return true;
            }
        });
        // Attachments sit behind the login, so the download needs the session cookie.
        web.setDownloadListener((url, userAgent, disposition, mime, length) -> {
            Uri uri = Uri.parse(url);
            if (!sameOrigin(uri)) { openOutside(uri); return; }
            DownloadManager.Request r = new DownloadManager.Request(uri);
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) r.addRequestHeader("Cookie", cookie);
            String name = URLUtil.guessFileName(url, disposition, mime);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            try {
                ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
                Toast.makeText(this, "Downloading " + name, Toast.LENGTH_SHORT).show();
            } catch (SecurityException e) { // Android 9 and older need a storage permission we do not ask for
                openOutside(uri);
            }
        });

        server = getPreferences(MODE_PRIVATE).getString("server", null);
        if (server == null) askServer();
        else web.loadUrl(server);
    }

    private boolean sameOrigin(Uri u) {
        if (server == null) return false;
        Uri s = Uri.parse(server);
        return s.getScheme().equalsIgnoreCase(u.getScheme()) && s.getEncodedAuthority().equalsIgnoreCase(u.getEncodedAuthority());
    }

    private void openOutside(Uri u) {
        String scheme = u.getScheme() == null ? "" : u.getScheme();
        if (!scheme.equals("http") && !scheme.equals("https") && !scheme.equals("mailto")) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No app can open this link", Toast.LENGTH_SHORT).show();
        }
    }

    /** https anywhere; plain http only on this device or a private network. */
    private static String clean(String input) {
        String text = input.trim();
        if (!text.contains("://")) text = "https://" + text;
        Uri u = Uri.parse(text);
        String host = u.getHost();
        if (host == null || host.isEmpty() || u.getScheme() == null) return null;
        boolean local = host.equals("localhost") || host.matches("(127|10)\\.\\d+\\.\\d+\\.\\d+|192\\.168\\.\\d+\\.\\d+|172\\.(1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+");
        if (!u.getScheme().equals("https") && !(u.getScheme().equals("http") && local)) return null;
        return u.getScheme() + "://" + u.getEncodedAuthority();
    }

    private void askServer() {
        EditText address = new EditText(this);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setText(server == null ? DEFAULT_SERVER : server);
        new AlertDialog.Builder(this)
                .setTitle("Friday server address")
                .setView(address)
                .setCancelable(false)
                .setPositiveButton("Connect", (dialog, which) -> {
                    String url = clean(address.getText().toString());
                    if (url == null) {
                        Toast.makeText(this, "Use an https address (http only on your own network)", Toast.LENGTH_LONG).show();
                        askServer();
                        return;
                    }
                    server = url;
                    getPreferences(MODE_PRIVATE).edit().putString("server", url).apply();
                    web.clearHistory();
                    web.loadUrl(url);
                })
                .show();
    }

    private void unreachable(String reason) {
        if (isFinishing()) return;
        new AlertDialog.Builder(this)
                .setTitle("Cannot reach Friday")
                .setMessage(server + "\n" + reason)
                .setPositiveButton("Retry", (d, w) -> web.loadUrl(server))
                .setNeutralButton("Change server", (d, w) -> askServer())
                .show();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != PICK_FILES || pendingFiles == null) return;
        Uri[] picked = null;
        if (result == RESULT_OK && data != null && data.getClipData() != null) {
            picked = new Uri[data.getClipData().getItemCount()];
            for (int i = 0; i < picked.length; i++) picked[i] = data.getClipData().getItemAt(i).getUri();
        } else {
            picked = WebChromeClient.FileChooserParams.parseResult(result, data);
        }
        pendingFiles.onReceiveValue(picked);
        pendingFiles = null;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) { web.goBack(); return; }
        new AlertDialog.Builder(this)
                .setTitle("Friday")
                .setPositiveButton("Close app", (d, w) -> finish())
                .setNeutralButton("Change server", (d, w) -> askServer())
                .setNegativeButton("Cancel", null)
                .show();
    }
}
