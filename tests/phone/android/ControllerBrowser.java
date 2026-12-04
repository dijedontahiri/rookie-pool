package org.rookie.qa.controller;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Native test host for the installed Android System WebView. The page, sockets,
 * camera policy and touch handling come from the normal controller and WebView. */
public final class ControllerBrowser extends Activity {
    private WebView page;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        WebView.setWebContentsDebuggingEnabled(true);
        page = new WebView(this);
        page.getSettings().setJavaScriptEnabled(true);
        page.getSettings().setDomStorageEnabled(true);
        page.getSettings().setUseWideViewPort(true);
        page.setWebViewClient(new WebViewClient());
        setContentView(page);
        open(getIntent());
    }

    @Override public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        open(intent);
    }

    private void open(Intent intent) {
        Uri url = intent.getData();
        if (url == null || !"http".equals(url.getScheme()) || url.getHost() == null ||
                !url.getHost().matches("127\\.0\\.0\\.1|10\\.[0-9.]+|192\\.168\\.[0-9.]+|172\\.(1[6-9]|2[0-9]|3[01])\\.[0-9.]+")) {
            finish();
            return;
        }
        page.loadUrl(url.toString());
    }

    @Override public void onDestroy() {
        if (page != null) page.destroy();
        super.onDestroy();
    }
}
