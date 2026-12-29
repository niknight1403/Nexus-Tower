import de.niknight.nexustower.FilePolicy;
import de.niknight.nexustower.FileAnalysis;
import java.util.*;
public class FileAnalysisTest {
  public static void main(String[] args) {
    FileAnalysis.Item a=new FileAnalysis.Item("a","Foto.JPG","image/jpeg",10,1);
    FileAnalysis.Item b=new FileAnalysis.Item("b","foto-kopie.jpg","image/jpeg",10,2);
    FileAnalysis.Item c=new FileAnalysis.Item("c","anderes.txt","text/plain",5,3);
    FileAnalysis.Item d=new FileAnalysis.Item("d","unknown","x",-1,0);
    List<FileAnalysis.Item> xs=Arrays.asList(a,b,c,d);
    a.sha256="a".repeat(64); b.sha256="a".repeat(64); c.sha256="a".repeat(64);d.sha256="a".repeat(64);
    if (FileAnalysis.find(xs,"FOTO").size()!=2) throw new AssertionError("case-insensitive search");
    if (FileAnalysis.find(xs,"  ").size()!=0) throw new AssertionError("empty search");
    if (FileAnalysis.largest(xs,2).size()!=2 || FileAnalysis.largest(xs,2).get(0).size!=10) throw new AssertionError("largest");
    if (FileAnalysis.largest(xs,-1).size()!=0) throw new AssertionError("negative limit");
    if (FileAnalysis.duplicates(xs).size()!=1 || FileAnalysis.duplicates(xs).get(0).size()!=2) throw new AssertionError("size and full hash");
    if(!FilePolicy.canRemove(a,b)||FilePolicy.canRemove(a,a)||FilePolicy.canRemove(a,c)||FilePolicy.canRemove(a,d))throw new AssertionError("deletion guard");
    if(!FilePolicy.tip(xs).contains("10 Bytes")||FilePolicy.sorted(xs,"datum").get(0)!=c||FilePolicy.sorted(xs,"name").get(0)!=c||FilePolicy.sorted(xs,"größe").get(0).size!=10||xs.get(0)!=a) throw new AssertionError("tip and order");
    b.sha256="bad"; if (!FileAnalysis.duplicates(xs).isEmpty()) throw new AssertionError("invalid hash");
    b.sha256=null; if (!FileAnalysis.duplicates(xs).isEmpty()) throw new AssertionError("unhashed");
    b.sha256="b".repeat(64); if (!FileAnalysis.duplicates(xs).isEmpty()) throw new AssertionError("different contents");
    System.out.println("FileAnalysis + FilePolicy OK");
  }
}
