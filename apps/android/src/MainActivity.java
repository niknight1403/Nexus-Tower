package de.niknight.nexustower;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.*;
import java.io.*;

public final class MainActivity extends Activity {
    private static final String HOME = "https://appassets.androidplatform.net/index.html";
    private WebView tower;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        tower = new WebView(this);
        tower.setBackgroundColor(0xff07090e);
        tower.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        WebSettings settings = tower.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(false);
        tower.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                String link=req.getUrl().toString();
                if (req.isForMainFrame() && req.hasGesture() && (link.startsWith("https://de.wikipedia.org/wiki/") || link.startsWith("https://en.wikipedia.org/wiki/"))) {
                    try { startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW,req.getUrl())); }
                    catch (android.content.ActivityNotFoundException ignored) {}
                }
                return !HOME.equals(link);
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (HOME.equals(url)) {
                    try {
                        return new WebResourceResponse("text/html", "UTF-8", getAssets().open("index.html"));
                    } catch (IOException e) { throw new IllegalStateException(e); }
                }
                if (!req.isForMainFrame() && "GET".equals(req.getMethod()) &&
                    (url.startsWith("https://api.github.com/repos/") || url.startsWith("https://de.wikipedia.org/w/api.php?") || url.startsWith("https://en.wikipedia.org/w/api.php?"))) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
        });
        setContentView(tower);
        tower.loadUrl(HOME);
    }
    @Override protected void onDestroy() {
        tower.destroy();
        super.onDestroy();
    }
}
