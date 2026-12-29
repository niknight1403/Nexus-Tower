package de.niknight.nexustower;

import android.app.Activity;
import android.os.Bundle;
import android.content.Intent;
import android.widget.Button;
import android.widget.LinearLayout;
import android.webkit.*;
import java.io.*;

public final class MainActivity extends Activity {
    private static final String HOME = "https://appassets.androidplatform.net/index.html";
    private WebView tower;
    private FileAgent fileAgent;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        tower = new WebView(this);
        tower.setBackgroundColor(0xff07090e);
        WebSettings settings = tower.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(false);
        tower.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                return !HOME.equals(req.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (HOME.equals(url)) {
                    try {
                        return new WebResourceResponse("text/html", "UTF-8", getAssets().open("index.html"));
                    } catch (IOException e) { throw new IllegalStateException(e); }
                }
                if (!req.isForMainFrame() && "GET".equals(req.getMethod()) &&
                    url.startsWith("https://api.github.com/repos/")) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
        });
        fileAgent = new FileAgent(this);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        Button files = new Button(this);
        files.setText("DateiAgent · Speicher öffnen");
        files.setOnClickListener(v -> fileAgent.open());
        layout.addView(files);
        layout.addView(tower, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);
        tower.loadUrl(HOME);
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (fileAgent != null) fileAgent.onActivityResult(request, result, data);
    }
    @Override protected void onDestroy() {
        if (fileAgent != null) fileAgent.destroy();
        tower.destroy();
        super.onDestroy();
    }
}
