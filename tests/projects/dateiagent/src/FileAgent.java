package de.niknight.nexustower;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.widget.*;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Session-only SAF access. Only confirmed duplicate removal. */
public final class FileAgent {
    private static final int REQUEST_TREE=746;
    private static final int MAX_ENTRIES=25000, MAX_DEPTH=24, MAX_HASH_FILES=1000;
    private static final long MAX_FILE_BYTES=256L*1024*1024, MAX_HASH_BYTES=2048L*1024*1024;
    private final Activity activity;
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private final Handler main=new Handler(Looper.getMainLooper());
    private Uri tree;
    private List<FileAnalysis.Item> items=new ArrayList<>();
    private TextView output;
    private Button scan, choose, send;
    private boolean busy, incomplete;
    private String digestNote="Duplikate wurden noch nicht geprüft.";
    public FileAgent(Activity activity) { this.activity=activity; }
    public void open() {
        LinearLayout box=new LinearLayout(activity); box.setOrientation(LinearLayout.VERTICAL);
        int p=(int)(16*activity.getResources().getDisplayMetrics().density); box.setPadding(p,p,p,p);
        TextView info=new TextView(activity);
        info.setText("DateiAgent · lokal\nWähle einen freigegebenen Ordner. Duplikate nur nach Einzelbestätigung löschen. Private App-Daten und gesperrte Android-Ordner sind nicht zugänglich."); box.addView(info);
        choose=new Button(activity); choose.setText("Ordner auswählen"); box.addView(choose);
        scan=new Button(activity); scan.setText("Ordner analysieren"); box.addView(scan);
        EditText input=new EditText(activity); input.setSingleLine(true); input.setHint("z. B. finde foto oder duplikate"); box.addView(input);
        send=new Button(activity); send.setText("Befehl ausführen"); box.addView(send);
        ScrollView scroll=new ScrollView(activity); output=new TextView(activity); output.setText("Befehle: übersicht, große dateien, finde NAME, duplikate, hilfe"); output.setTextIsSelectable(true); scroll.addView(output);
        box.addView(scroll,new LinearLayout.LayoutParams(-1,(int)(220*activity.getResources().getDisplayMetrics().density)));
        choose.setOnClickListener(v->chooseFolder()); scan.setOnClickListener(v->scanFolder());
        send.setOnClickListener(v->{String command=input.getText().toString().trim();input.setText("");command(command);});
        ScrollView outer=new ScrollView(activity);outer.addView(box); controls(!busy); if(!items.isEmpty()&&!busy)overview();
        new AlertDialog.Builder(activity).setTitle("DateiAgent · Speicher").setView(outer).setNegativeButton("Schließen",(d,w)->{}).show();
    }
    private void chooseFolder() {
        if (busy) return;
        Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try { activity.startActivityForResult(i,REQUEST_TREE); }
        catch (RuntimeException e) { show("Die Ordnerauswahl ist auf diesem Gerät nicht verfügbar."); }
    }
    public boolean onActivityResult(int request,int result,Intent data) {
        if (request!=REQUEST_TREE) return false;
        if (result!=Activity.RESULT_OK || data==null || data.getData()==null) { show("Kein Ordner ausgewählt."); return true; }
        tree=data.getData(); items=new ArrayList<>(); incomplete=false; digestNote="Duplikate wurden noch nicht geprüft.";
        scanFolder(); return true;
    }
    private void show(String text) { if (output!=null) output.setText(text); }
    private void controls(boolean enabled) { busy=!enabled; if (scan!=null) scan.setEnabled(enabled); if (choose!=null) choose.setEnabled(enabled); if(send!=null) send.setEnabled(enabled); }
    private void scanFolder() {
        if (busy) return;
        if (tree==null) { show("Wähle zuerst einen Ordner aus."); return; }
        final Uri selected=tree; controls(false); show("Dateinamen und Größen werden lokal gelesen …");
        executor.execute(()->{
            final List<FileAnalysis.Item> found=new ArrayList<>();
            final boolean[] partial={false};
            try { collect(selected,DocumentsContract.getTreeDocumentId(selected),0,new HashSet<>(),found,partial,new int[]{0}); }
            catch (RuntimeException e) { partial[0]=true; }
            main.post(()->{items=found;incomplete=partial[0];digestNote="Duplikate wurden noch nicht geprüft.";controls(true);overview();});
        });
    }
    private void collect(Uri tree,String parent,int depth,Set<String> visited,List<FileAnalysis.Item> found,boolean[] partial,int[] seen) {
        if (depth>MAX_DEPTH || !visited.add(parent)) { partial[0]=true; return; }
        Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(tree,parent);
        String[] columns={DocumentsContract.Document.COLUMN_DOCUMENT_ID,DocumentsContract.Document.COLUMN_DISPLAY_NAME,DocumentsContract.Document.COLUMN_MIME_TYPE,DocumentsContract.Document.COLUMN_SIZE,DocumentsContract.Document.COLUMN_LAST_MODIFIED};
        try (Cursor c=activity.getContentResolver().query(children,columns,null,null,null)) {
            if (c==null) {partial[0]=true;return;}
            int id=c.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID), name=c.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME), mime=c.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE), size=c.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE), mod=c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
            if(id<0 || name<0 || mime<0){partial[0]=true;return;}
            while(c.moveToNext()) {
                if (Thread.currentThread().isInterrupted() || ++seen[0]>MAX_ENTRIES) {partial[0]=true;break;}
                String doc=c.getString(id), title=c.getString(name), type=c.getString(mime);
                if(doc==null || title==null || type==null) {partial[0]=true;continue;}
                if(DocumentsContract.Document.MIME_TYPE_DIR.equals(type)) collect(tree,doc,depth+1,visited,found,partial,seen);
                else if (visited.add(doc)) found.add(new FileAnalysis.Item(doc,title.length()>1024?title.substring(0,1024):title,type,size<0||c.isNull(size)?-1:c.getLong(size),mod<0||c.isNull(mod)?0:c.getLong(mod)));
                else partial[0]=true;
                if(seen[0]>MAX_ENTRIES) break;
            }
        } catch (RuntimeException e) {partial[0]=true;}
    }
    private void overview() {
        long total=0; int unknown=0;
        for(FileAnalysis.Item i:items) if(i.size>=0) total+=i.size; else unknown++;
        show("Erfasst: "+items.size()+" Dateien · "+human(total)+(unknown>0?" · "+unknown+" ohne Größenangabe":"")+(incomplete?"\nUNVOLLSTÄNDIG: Zugriff oder Analysegrenze erreicht.":"")+"\n\nTipp: "+FilePolicy.tip(items)+" Es wird nichts automatisch gelöscht.\n"+digestNote);
    }
    private static String human(long n){if(n<1048576L)return n+" Bytes";return String.format(Locale.ROOT,"%.1f MiB",n/1048576.0);}
    private void command(String raw) {
        if (busy) return;
        String command=raw.trim(), lower=command.toLowerCase(Locale.ROOT);
        if(lower.equals("hilfe")||lower.isEmpty()) {show("Befehle: übersicht · große dateien · finde NAME · duplikate\nsortiere nach name / größe / datum / typ · lösche duplikat NUMMER"); return;}
        if(lower.matches("lösche duplikat [0-9]{1,5}")){confirm(Integer.parseInt(lower.substring(lower.lastIndexOf(' ')+1))-1);return;}
        if(lower.matches("sortiere (nach )?(name|größe|datum|typ)")){
            List<FileAnalysis.Item> sorted=FilePolicy.sorted(items,lower.substring(lower.lastIndexOf(' ')+1));
            StringBuilder result=new StringBuilder("Sortierte Ansicht · bis zu 100 Dateien\n");
            for(FileAnalysis.Item x:sorted.subList(0,Math.min(100,sorted.size())))result.append(x.name).append(" · ").append(x.mime).append(" · ").append(x.size<0?"?":human(x.size)).append(" · ").append(x.modified>0?new Date(x.modified).toString():"?").append('\n');
            show(result.toString());return;
        }
        if(lower.equals("analyse")){scanFolder();return;}
        if(lower.equals("übersicht")||lower.equals("tipps")) {overview();return;}
        if(lower.startsWith("finde ") || lower.startsWith("suche ")) {
            List<FileAnalysis.Item> matches=FileAnalysis.find(items,command.substring(6)); StringBuilder s=new StringBuilder("Treffer: "+matches.size()+"\n");
            for(FileAnalysis.Item i:matches.subList(0,Math.min(50,matches.size())))s.append(i.name).append(" · ").append(i.size>=0?human(i.size):"Größe unbekannt").append('\n');
            if(incomplete)s.append("Suche nur in den erfassten Dateien; Analyse war unvollständig."); show(s.toString()); return;
        }
        if(lower.equals("große dateien")||lower.equals("grosse dateien")) {
            StringBuilder s=new StringBuilder("Größte erfasste Dateien (keine Löschfreigabe):\n"); for(FileAnalysis.Item i:FileAnalysis.largest(items,20)) if(i.size>=0)s.append(i.name).append(" · ").append(human(i.size)).append('\n'); if(incomplete)s.append("Analyse unvollständig.");show(s.toString());return;
        }
        if(lower.equals("duplikate")) {hashDuplicates();return;}
        show("Befehl nicht erkannt. Nutze: übersicht, große dateien, finde NAME oder duplikate. Weitere Befehle: hilfe.");
    }
    private void hashDuplicates() {
        if(tree==null || items.isEmpty()){show("Zuerst einen Ordner analysieren.");return;}
        controls(false);show("Mögliche Duplikate werden mit SHA-256 geprüft …"); final Uri selected=tree; final List<FileAnalysis.Item> snapshot=new ArrayList<>(items);
        executor.execute(()->{
            Map<Long,Integer> sizes=new HashMap<>(); for(FileAnalysis.Item i:snapshot) if(i.size>=0)sizes.put(i.size,sizes.getOrDefault(i.size,0)+1);
            int count=0, skipped=0;long bytes=0;
            for(FileAnalysis.Item i:snapshot) {
                if(Thread.currentThread().isInterrupted())return;
                i.sha256=null;
                if(i.size<0){skipped++;continue;} if(sizes.getOrDefault(i.size,0)<2) continue;
                if(i.size>MAX_FILE_BYTES || count>=MAX_HASH_FILES || i.size>MAX_HASH_BYTES-bytes) {skipped++;continue;}
                count++; bytes+=i.size;
                try { i.sha256=hash(selected,i); } catch(Exception e) {skipped++;}
            }
            final int skip=skipped, hashed=count; final List<List<FileAnalysis.Item>> groups=FileAnalysis.duplicates(snapshot);
            main.post(()->{controls(true);digestNote="Prüfung: "+hashed+" Kandidaten, "+skip+" übersprungen.";StringBuilder out=new StringBuilder("Duplikatgruppen: "+groups.size()+"\n"+digestNote+"\n");for(List<FileAnalysis.Item> g:groups){out.append("\nGleicher SHA-256 und gleiche Größe:\n");for(FileAnalysis.Item i:g)out.append("#").append(items.indexOf(i)+1).append(" · ").append(i.id).append(" · ").append(i.name).append(" · ").append(human(i.size)).append('\n');}if(skip>0 || incomplete)out.append("\nUnvollständiger Scan: Weitere Duplikate können fehlen.");out.append("\n").append(FilePolicy.tip(items)).append("\nZum Prüfen: lösche duplikat NUMMER");show(out.toString());});
        });
    }
    private String hash(Uri selected,FileAnalysis.Item i) throws Exception {
                try (InputStream in=activity.getContentResolver().openInputStream(DocumentsContract.buildDocumentUriUsingTree(selected,i.id))) {
                    if(in==null) throw new IllegalStateException();
                    MessageDigest digest=MessageDigest.getInstance("SHA-256"); byte[] buffer=new byte[32768]; int n, zeroReads=0; long read=0;
                    while((n=in.read(buffer))!=-1){
                        if (Thread.currentThread().isInterrupted()) throw new IllegalStateException();
                        if (n==0) { if (++zeroReads>10) throw new IllegalStateException(); continue; }
                        zeroReads=0; read+=n;
                        if(read>i.size || read>MAX_FILE_BYTES) throw new IllegalStateException();
                        digest.update(buffer,0,n);
                    }
                    if(read!=i.size)throw new IllegalStateException();
                    StringBuilder hex=new StringBuilder(); for(byte b:digest.digest())hex.append(String.format(Locale.ROOT,"%02x",b&255));return hex.toString();
                }
    }
    // A SAF ID can be reused after a rename. Reject stale entries and directories,
    // including replacements made while a large duplicate was being hashed.
    private boolean unchanged(Uri selected, FileAnalysis.Item item, boolean deleting) {
        Uri uri=DocumentsContract.buildDocumentUriUsingTree(selected,item.id);
        String[] columns={DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            DocumentsContract.Document.COLUMN_FLAGS};
        try(Cursor c=activity.getContentResolver().query(uri,columns,null,null,null)){
            if(c==null || c.getCount()!=1 || !c.moveToFirst()) return false;
            for(String key:columns) if(c.isNull(c.getColumnIndexOrThrow(key)))return false;
            return item.id.equals(c.getString(c.getColumnIndexOrThrow(columns[0])))
                && item.name.equals(c.getString(c.getColumnIndexOrThrow(columns[1])))
                && !DocumentsContract.Document.MIME_TYPE_DIR.equals(item.mime)
                && item.mime.equals(c.getString(c.getColumnIndexOrThrow(columns[2])))
                && item.size==c.getLong(c.getColumnIndexOrThrow(columns[3]))
                && item.modified>0 && item.modified==c.getLong(c.getColumnIndexOrThrow(columns[4]))
                && (!deleting || (c.getInt(c.getColumnIndexOrThrow(columns[5]))
                    & DocumentsContract.Document.FLAG_SUPPORTS_DELETE)!=0);
        }
    }
    private static boolean ambiguous(String text) {
        return text.matches("(?s).*[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}].*");
    }
    private void confirm(int index) {
        if(tree==null || index<0 || index>=items.size()){show("Ungültige Nummer. Erst duplikate ausführen.");return;}
        final FileAnalysis.Item target=items.get(index);
        final Uri selected=tree;
        if(!"com.android.externalstorage.documents".equals(selected.getAuthority())){
            show("Löschen nur im lokalen Android-Speicher möglich.");return;
        }
        if(ambiguous(target.id)||ambiguous(target.name)){
            show("Uneindeutige Steuerzeichen im Dateinamen. Löschung gesperrt.");return;
        }
        for(FileAnalysis.Item keep:items) if(FilePolicy.canRemove(target,keep)
                && !ambiguous(keep.id) && !ambiguous(keep.name)){
            new AlertDialog.Builder(activity).setTitle("Endgültig löschen?")
                .setMessage("Löschen #"+(index+1)+" · "+target.id+" · "+target.size+" Bytes\nBehalten · "+keep.id+"\nKein Papierkorb. Vorher sichern.")
                .setNegativeButton("Abbrechen",null)
                .setPositiveButton("Einzeln löschen",(dialog,which)->{
                    if(busy||tree!=selected||!items.contains(target)||!items.contains(keep))return;
                    controls(false);show("Beide Dateien erneut prüfen …");
                    executor.execute(()->{
                        boolean deleted=false;
                        try{
                            Uri uri=DocumentsContract.buildDocumentUriUsingTree(selected,target.id);
                            if(FilePolicy.canRemove(target,keep)
                               && unchanged(selected,target,true) && unchanged(selected,keep,false)
                               && hash(selected,keep).equals(keep.sha256)
                               && hash(selected,target).equals(target.sha256)
                               && unchanged(selected,keep,false) && unchanged(selected,target,true)
                               && !Thread.currentThread().isInterrupted())
                               deleted=DocumentsContract.deleteDocument(activity.getContentResolver(),uri);
                        }catch(Exception ignored){}
                        final boolean ok=deleted;
                        main.post(()->{if(ok)items.remove(target);for(FileAnalysis.Item i:items)i.sha256=null;
                            digestNote="Duplikate erneut prüfen.";controls(true);show(ok?"Eine Kopie gelöscht. Erneut analysieren.":"Löschung nicht bestätigt. Dateien und Rechte prüfen.");});
                    });
                }).show();
            return;
        }
        show("Keine bestätigte zweite Kopie. Zuerst duplikate ausführen.");
    }
    public void destroy(){executor.shutdownNow();main.removeCallbacksAndMessages(null);output=null;scan=null;choose=null;send=null;}
}
