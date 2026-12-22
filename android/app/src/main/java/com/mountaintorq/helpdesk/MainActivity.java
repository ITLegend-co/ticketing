package com.mountaintorq.helpdesk;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.graphics.Color;
import android.view.View;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONObject;
import java.util.Collections;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
  private static final String HOME="https://itlegend-co.github.io/ticketing/";
  private final java.util.concurrent.ExecutorService outboxExecutor=Executors.newSingleThreadExecutor();
  private WebView web;
  private AppUpdates appUpdates;
  private ProgressBar progress;
  private LinearLayout offline;
  private ValueCallback<Uri[]> chooser;
  private byte[] pendingDownload;
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    LinearLayout root=new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setBackgroundColor(Color.rgb(245,247,251));
    root.setOnApplyWindowInsetsListener((v,insets)->{
      v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
      return insets;
    });
    progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
    root.addView(progress,new LinearLayout.LayoutParams(-1,6));
    offline=new LinearLayout(this);offline.setOrientation(LinearLayout.VERTICAL);offline.setPadding(32,48,32,32);
    TextView message=new TextView(this);message.setText("Helpdesk could not load. Check your connection and tap Retry.");message.setTextSize(18);
    Button retry=new Button(this);retry.setText("Retry");retry.setOnClickListener(v->retry());
    offline.addView(message);offline.addView(retry);offline.setVisibility(View.GONE);root.addView(offline);
    appUpdates=new AppUpdates(this,root);
    web=new WebView(this);root.addView(web,new LinearLayout.LayoutParams(-1,0,1));
    setContentView(root);
    WebSettings settings=web.getSettings();
    settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
    // The service worker caches only the static app shell, never authenticated API responses.
    settings.setCacheMode(WebSettings.LOAD_DEFAULT);
    settings.setAllowFileAccess(false);settings.setAllowContentAccess(true);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setUserAgentString(settings.getUserAgentString()+" MountainTorqAndroid/"+BuildConfig.VERSION_NAME);
    CookieManager.getInstance().setAcceptCookie(true);
    CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
    web.setWebViewClient(new WebViewClient(){
      @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
        String url=request.getUrl().toString();
        if(NavigationPolicy.trusted(url))return false;
        if(request.isForMainFrame()) external(url);
        return true;
      }
      @Override public void onReceivedError(WebView v,WebResourceRequest request,WebResourceError error){
        if(request.isForMainFrame()){offline.setVisibility(View.VISIBLE);web.setVisibility(View.GONE);}
      }
      @Override public void onPageFinished(WebView v,String url){CookieManager.getInstance().flush();}
    });
    web.setWebChromeClient(new WebChromeClient(){
      @Override public void onProgressChanged(WebView v,int value){progress.setProgress(value);progress.setVisibility(value==100?View.GONE:View.VISIBLE);}
      @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> callback,FileChooserParams params){
        if(!NavigationPolicy.trusted(v.getUrl()))return false;
        if(chooser!=null)chooser.onReceiveValue(null);
        chooser=callback;
        Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT);pick.setType("image/*");pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
        try {startActivityForResult(pick,10);}catch(Exception e){chooser.onReceiveValue(null);chooser=null;}
        return true;
      }
    });
    if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
      WebViewCompat.addWebMessageListener(web,"MTTicketAlerts",Collections.singleton("https://itlegend-co.github.io"),(view,event,origin,mainFrame,reply)->{
        if (mainFrame && NavigationPolicy.trusted(view.getUrl())) ticketRequest(event.getData(),reply);
      });
      WebViewCompat.addWebMessageListener(web,"MTOutbox",Collections.singleton("https://itlegend-co.github.io"),(view,event,origin,mainFrame,reply)->{
        if(!mainFrame || !NavigationPolicy.trusted(view.getUrl()))return;
        String data=event.getData();if(data==null||data.length()>36*1024*1024)return;
        outboxExecutor.execute(()->{
          JSONObject response=new JSONObject();
          try{JSONObject request=new JSONObject(data);response.put("requestId",request.getString("requestId"));response.put("result",OutboxBridge.handle(getApplicationContext(),request)).put("ok",true);
            if("enqueue".equals(request.optString("action")))runOnUiThread(()->{
              if(android.os.Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED && !getPreferences(0).getBoolean("askedUploads",false)){
                getPreferences(0).edit().putBoolean("askedUploads",true).apply();requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},12);
              }
            });
          }catch(Exception e){try{response.put("ok",false);}catch(Exception ignored){}}
          runOnUiThread(()->{if(!isDestroyed())reply.postMessage(response.toString());});
        });
      });
      WebViewCompat.addWebMessageListener(web,"MTCalendar",Collections.singleton("https://itlegend-co.github.io"),(view,event,origin,mainFrame,reply)->{
        if(!mainFrame || !NavigationPolicy.trusted(view.getUrl()))return;
        String data=event.getData();if(data==null||data.length()>256000)return;
        outboxExecutor.execute(()->{try{
          JSONObject request=new JSONObject(data);CalendarReminderWorker.sync(getApplicationContext(),request);
          if(request.getJSONArray("notices").length()>0)runOnUiThread(()->{
            if(android.os.Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED && !getPreferences(0).getBoolean("askedCalendar",false)){
              getPreferences(0).edit().putBoolean("askedCalendar",true).apply();requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},13);
            }
          });
        }catch(Exception ignored){}});
      });
      WebViewCompat.addWebMessageListener(web,"MTFile",Collections.singleton("https://itlegend-co.github.io"),(view,messageEvent,origin,mainFrame,reply)->{
        if(!mainFrame || !NavigationPolicy.trusted(view.getUrl()))return;
        try {
          String data=messageEvent.getData();
          if(data==null || data.length()>32*1024*1024)throw new Exception();
          JSONObject object=new JSONObject(data);
          String mime=object.getString("mime");
          String extension;
          switch(mime){
            case "application/pdf":extension=".pdf";break;
            case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":extension=".xlsx";break;
            case "image/png":extension=".png";break;
            case "image/jpeg":extension=".jpg";break;
            case "image/webp":extension=".webp";break;
            default:throw new Exception();
          }
          if(pendingDownload!=null){toast("Finish saving the current file first.");return;}
          byte[] bytes=android.util.Base64.decode(object.getString("data"),android.util.Base64.DEFAULT);
          if(bytes.length>24*1024*1024)throw new Exception();
          pendingDownload=bytes;
          Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT);save.setType(mime);save.addCategory(Intent.CATEGORY_OPENABLE);
          save.putExtra(Intent.EXTRA_TITLE,"Helpdesk-download"+extension);
          startActivityForResult(save,11);
        }catch(Exception e){pendingDownload=null;toast("Could not save this file. Open the helpdesk website in your browser to download it.");}
      });
    }
    web.setDownloadListener((url,ua,disposition,mime,length)->{
      if(url.startsWith("blob:https://itlegend-co.github.io/") && NavigationPolicy.trusted(web.getUrl()) && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
        String script="fetch("+JSONObject.quote(url)+").then(r=>r.blob()).then(b=>{if(b.size>25165824)throw Error();const f=new FileReader();f.onload=()=>MTFile.postMessage(JSON.stringify({mime:b.type,data:f.result.split(',')[1]}));f.readAsDataURL(b)}).catch(()=>alert('Open the helpdesk website in your browser to download this file.'));";
        web.evaluateJavascript(script,null);
      } else external(url);
    });
    String ticket=ticketFrom(getIntent());
    if (ticket!=null && state==null) web.loadUrl(HOME+"?ticket="+Uri.encode(ticket));
    else if(getIntent().getBooleanExtra("calendar",false)) web.loadUrl(HOME+"?calendar=1");
    else if(state==null || web.restoreState(state)==null) web.loadUrl(HOME);
  }
  private androidx.webkit.JavaScriptReplyProxy permissionReply;
  private String permissionId;

  private void ticketReply(androidx.webkit.JavaScriptReplyProxy reply,String id,boolean ok,String token) {
    try {
      if (!isDestroyed() && NavigationPolicy.trusted(web.getUrl())) {
        JSONObject response=new JSONObject().put("requestId",id).put("ok",ok);
        if (token!=null) response.put("token",token);
        reply.postMessage(response.toString());
      }
    } catch (Exception ignored) { /* The originating page was closed. */ }
  }

  @Override public void onRequestPermissionsResult(int requestCode,String[] permissions,int[] results) {
    super.onRequestPermissionsResult(requestCode,permissions,results);
    if (requestCode==14 && permissionReply!=null) {
      ticketReply(permissionReply,permissionId,TicketAlerts.allowed(this),null);
      permissionReply=null; permissionId=null;
    }
  }

  private void ticketRequest(String raw,androidx.webkit.JavaScriptReplyProxy reply) {
    if (raw==null || raw.length()>4096) return;
    try {
      JSONObject request=new JSONObject(raw);
      String id=request.getString("requestId"), action=request.getString("action");
      String binding=request.optString("binding");
      if (!id.matches("[0-9a-f]{32}")) return;
      if ("permission".equals(action) && android.os.Build.VERSION.SDK_INT>=33 &&
          checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED &&
          permissionReply==null) {
        permissionReply=reply;permissionId=id;
        requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},14);
        return;
      }
      boolean ok=false;
      switch(action) {
        case "permission": ok=TicketAlerts.allowed(this);break;
        case "bind": ok=TicketAlerts.bind(this,binding);break;
        case "clear": ok=TicketAlerts.clear(this,binding);break;
        case "show": ok=TicketAlerts.show(this,binding,request.optString("ticketId"),request.optString("eventId"),request.optString("title"));break;
        case "token":
          try {
            TicketAlerts.connect(getApplicationContext(),binding,request.getString("appId"),request.getString("apiKey")).getToken()
              .addOnCompleteListener(task->{
                boolean valid=task.isSuccessful() && TicketAlerts.bound(this,binding);
                ticketReply(reply,id,valid,valid?task.getResult():null);
              });
            return;
          } catch (RuntimeException ignored) { break; }
        default: break;
      }
      ticketReply(reply,id,ok,null);
    } catch (Exception ignored) { /* Ignore malformed bridge requests. */ }
  }

  private String ticketFrom(Intent intent) {
    String id=intent.getStringExtra("ticket");
    return id!=null && id.matches("[a-zA-Z0-9_-]{1,120}") &&
      TicketAlerts.bound(this,intent.getStringExtra("ticketBinding")) ? id : null;
  }

  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent); setIntent(intent);
    if (web==null) return;
    String ticket=ticketFrom(intent);
    if (ticket!=null) {
      if (NavigationPolicy.trusted(web.getUrl())) {
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('mt-ticket-click',{detail:"+JSONObject.quote(ticket)+"}))",null);
      } else web.loadUrl(HOME+"?ticket="+Uri.encode(ticket));
    } else if (intent.getBooleanExtra("calendar",false)) web.loadUrl(HOME+"?calendar=1");
  }
  private void toast(String text){Toast.makeText(this,text,Toast.LENGTH_LONG).show();}
  private void external(String url){
    if(url==null || !url.startsWith("https://")) {toast("This link cannot be opened in the app.");return;}
    try {startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));}catch(Exception e){toast("No browser is available.");}
  }
  private void retry(){offline.setVisibility(View.GONE);web.setVisibility(View.VISIBLE);if(NavigationPolicy.trusted(web.getUrl()))web.reload();else web.loadUrl(HOME);}
  @Override protected void onActivityResult(int request,int result,Intent data){
    super.onActivityResult(request,result,data);
    if(request==10 && chooser!=null){
      Uri[] selected=null;
      if(result==RESULT_OK && data!=null){
        if(data.getClipData()!=null){int count=Math.min(data.getClipData().getItemCount(),5);selected=new Uri[count];for(int i=0;i<count;i++)selected[i]=data.getClipData().getItemAt(i).getUri();}
        else if(data.getData()!=null)selected=new Uri[]{data.getData()};
      }
      chooser.onReceiveValue(selected);chooser=null;
    }
    if(request==11){
      byte[] bytes=pendingDownload;pendingDownload=null;
      if(result==RESULT_OK && data!=null && data.getData()!=null && bytes!=null){
        Uri uri=data.getData();
        java.util.concurrent.ExecutorService executor=Executors.newSingleThreadExecutor();
        executor.execute(()->{try(java.io.OutputStream out=getContentResolver().openOutputStream(uri)){if(out==null)throw new Exception();out.write(bytes);runOnUiThread(()->toast("File saved."));}catch(Exception e){runOnUiThread(()->toast("Could not save file."));}finally{executor.shutdown();}});
      }
    }
  }
  @Override protected void onResume(){super.onResume();if(appUpdates!=null)appUpdates.resume();}
  @Override protected void onPause(){if(appUpdates!=null)appUpdates.pause();super.onPause();}
  @Override public void onBackPressed(){if(web.canGoBack())web.goBack();else super.onBackPressed();}
  @Override protected void onSaveInstanceState(Bundle state){web.saveState(state);super.onSaveInstanceState(state);}
  @Override protected void onDestroy(){if(chooser!=null){chooser.onReceiveValue(null);chooser=null;}if(appUpdates!=null)appUpdates.close();outboxExecutor.shutdown();web.destroy();super.onDestroy();}
}



