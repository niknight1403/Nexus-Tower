package de.niknight.nexustower;

import java.util.*;

/** Pure, Android-independent helpers. Hashes must be SHA-256 of the entire file. */
public final class FileAnalysis {
    private FileAnalysis() {}
    public static final class Item {
        public final String id, name, mime;
        public final long size, modified;
        public String sha256;
        public Item(String id, String name, String mime, long size, long modified) {
            this.id=id; this.name=name; this.mime=mime; this.size=size; this.modified=modified;
        }
    }
    public static List<Item> find(List<Item> items, String query) {
        String needle=query.trim().toLowerCase(Locale.ROOT);
        List<Item> result=new ArrayList<>();
        if (needle.isEmpty()) return result;
        for (Item i:items) if (i.name.toLowerCase(Locale.ROOT).contains(needle)) result.add(i);
        return result;
    }
    public static List<Item> largest(List<Item> items, int limit) {
        List<Item> result=new ArrayList<>(items);
        result.sort((a,b)->Long.compare(b.size,a.size));
        return result.subList(0,Math.min(Math.max(0,limit),result.size()));
    }
    public static List<List<Item>> duplicates(List<Item> items) {
        Map<String,List<Item>> groups=new LinkedHashMap<>();
        for (Item i:items) {
            if (i.size<0 || i.sha256==null || !i.sha256.matches("[0-9a-f]{64}")) continue;
            groups.computeIfAbsent(i.size+":"+i.sha256, k->new ArrayList<>()).add(i);
        }
        List<List<Item>> result=new ArrayList<>();
        for (List<Item> group:groups.values()) if (group.size()>1) result.add(group);
        return result;
    }
}
