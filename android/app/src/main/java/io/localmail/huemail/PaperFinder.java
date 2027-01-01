package io.localmail.huemail;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;
import javax.xml.parsers.SAXParserFactory;
import org.json.*;
import org.xml.sax.*;
import org.xml.sax.helpers.DefaultHandler;

/** Public literature queries only. No mailbox credentials, project names or message content. */
final class PaperFinder {
  static final class Results {
    final List<JSONObject> papers = new ArrayList<>();
    final List<String> warnings = new ArrayList<>();
  }

  interface Service {
    String fetch(String url) throws Exception;
  }

  static String enc(String value) throws Exception {
    return URLEncoder.encode(value, "UTF-8");
  }

  static String trim(String s, int limit) {
    String text = s.replaceAll("\\s+", " ").trim();
    return text.length() <= limit ? text : text.substring(0, limit);
  }

  static String doi(String s) {
    String value =
        s.replaceFirst("(?i)^(https?://(dx\\.)?doi\\.org/|doi:\\s*)", "").toLowerCase(Locale.ROOT);
    return value.matches("10\\.\\d{4,9}/[^\\s,<>\"{}]{1,280}") ? value : "";
  }

  static boolean web(String href) {
    try {
      URI u = new URI(href);
      return href.length() <= 2048
          && "https".equalsIgnoreCase(u.getScheme())
          && u.getRawUserInfo() == null
          && u.getHost() != null
          && u.getHost().contains(".")
          && u.getPort() == -1;
    } catch (Exception no) {
      return false;
    }
  }

  static String field(JSONObject o, String name) {
    return o == null || o.isNull(name) ? "" : o.optString(name, "");
  }

  static String read(InputStream in, int limit) throws IOException {
    ByteArrayOutputStream buf = new ByteArrayOutputStream();
    byte[] chunk = new byte[8192];
    for (int n; (n = in.read(chunk)) != -1; ) {
      if (buf.size() + n > limit || Thread.currentThread().isInterrupted()) throw new IOException();
      buf.write(chunk, 0, n);
    }
    return new String(buf.toByteArray(), StandardCharsets.UTF_8);
  }

  static final class Rate extends IOException {}

  private static long arxivNext;

  static synchronized String network(String url) throws Exception {
    boolean ax = url.startsWith("https://export.arxiv.org/");
    if (ax && System.nanoTime() < arxivNext) throw new Rate();
    HttpsURLConnection conn = (HttpsURLConnection) new URL(url).openConnection();
    conn.setConnectTimeout(9000);
    conn.setReadTimeout(12000);
    conn.setInstanceFollowRedirects(false);
    conn.setRequestProperty("User-Agent", "hmail/2.3 (Android academic search)");
    try {
      int code = conn.getResponseCode();
      if (code == 429) throw new Rate();
      if (code != 200) throw new IOException();
      try (InputStream stream = conn.getInputStream()) {
        return read(stream, 5 * 1024 * 1024);
      }
    } finally {
      if (ax) arxivNext = System.nanoTime() + 3100000000L;
      conn.disconnect();
    }
  }

  static List<JSONObject> openalex(String json) throws Exception {
    JSONArray entries = new JSONObject(json).getJSONArray("results");
    List<JSONObject> rows = new ArrayList<>();
    for (int i = 0; i < entries.length() && rows.size() < 20; i++) {
      JSONObject o = entries.optJSONObject(i);
      String id = field(o, "id").replaceFirst("^.*/", ""), title = trim(field(o, "title"), 1000);
      if (!id.matches("W\\d+") || title.isEmpty()) continue;
      JSONObject loc = o.optJSONObject("primary_location"),
          best = o.optJSONObject("best_oa_location");
      String site = field(loc, "landing_page_url"), doi = doi(field(o, "doi"));
      if (!web(site))
        site = doi.isEmpty() ? "https://openalex.org/" + id : "https://doi.org/" + doi;
      String venue = field(loc == null ? null : loc.optJSONObject("source"), "display_name");
      String pdf = best != null && best.optBoolean("is_oa") ? field(best, "pdf_url") : "";
      if (!web(pdf) && loc != null && loc.optBoolean("is_oa")) pdf = field(loc, "pdf_url");
      JSONArray locations = o.optJSONArray("locations");
      for (int k = 0; !web(pdf) && locations != null && k < locations.length(); k++) {
        JSONObject copy = locations.optJSONObject(k);
        if (copy != null && copy.optBoolean("is_oa")) pdf = field(copy, "pdf_url");
      }
      List<String> authors = new ArrayList<>();
      JSONArray people = o.optJSONArray("authorships");
      for (int j = 0; people != null && j < people.length() && j < 100; j++) {
        JSONObject person = people.optJSONObject(j);
        if (person != null) {
          String name = field(person.optJSONObject("author"), "display_name");
          if (!name.isEmpty()) authors.add(trim(name, 180));
        }
      }
      JSONObject index = o.optJSONObject("abstract_inverted_index");
      TreeMap<Integer, String> words = new TreeMap<>();
      if (index != null) {
        Iterator<String> keys = index.keys();
        while (keys.hasNext() && words.size() < 3000) {
          String word = keys.next();
          JSONArray pos = index.optJSONArray(word);
          for (int p = 0; pos != null && p < pos.length() && p < 3000; p++) {
            int n = pos.optInt(p, -1);
            if (n >= 0 && n < 3000)
              words.put(n, word.length() <= 200 ? word : word.substring(0, 200));
          }
        }
      }
      rows.add(
          new JSONObject()
              .put("id", id)
              .put("title", title)
              .put("doi", doi)
              .put("landingUrl", site)
              .put("pdfUrl", web(pdf) ? pdf : "")
              .put("venue", venue.isEmpty() ? "OpenAlex" : venue)
              .put("authors", String.join(", ", authors))
              .put("year", o.optInt("publication_year", 0))
              .put("cited", o.optInt("cited_by_count", -1))
              .put("abstract", trim(String.join(" ", words.values()), 12000)));
    }
    return rows;
  }

  static List<JSONObject> arxiv(String xml) throws Exception {
    if (xml.contains("<!DOCTYPE") || xml.contains("<!ENTITY")) throw new IOException();
    List<JSONObject> out = new ArrayList<>();
    SAXParserFactory factory = SAXParserFactory.newInstance();
    factory.setNamespaceAware(true);
    factory
        .newSAXParser()
        .parse(
            new InputSource(new StringReader(xml)),
            new DefaultHandler() {
              Map<String, String> fields;
              StringBuilder buffer = new StringBuilder();
              List<String> names = new ArrayList<>();
              int depth;

              public InputSource resolveEntity(String p, String sys) throws SAXException {
                throw new SAXException("禁用外部实体");
              }

              public void startElement(String uri, String name, String raw, Attributes attrs)
                  throws SAXException {
                if (++depth > 32 || (depth == 1 && !name.equals("feed")))
                  throw new SAXException("无效文档");
                if (name.equals("entry")) {
                  fields = new HashMap<>();
                  names.clear();
                }
                buffer.setLength(0);
              }

              public void characters(char[] c, int start, int len) {
                if (buffer.length() < 14000)
                  buffer.append(c, start, Math.min(len, 14000 - buffer.length()));
              }

              public void endElement(String uri, String name, String raw) throws SAXException {
                depth--;
                if (fields == null) return;
                String value = trim(buffer.toString(), 12000);
                if (name.equals("name") && names.size() < 100) names.add(trim(value, 180));
                if (!name.equals("entry")) {
                  fields.put(name, value);
                  return;
                }
                String id =
                    fields
                        .getOrDefault("id", "")
                        .replaceFirst("^https?://(www\\.)?arxiv\\.org/abs/", "");
                String title = trim(fields.getOrDefault("title", ""), 1000);
                if (title.equals("Error")) throw new SAXException("arXiv 拒绝请求");
                if (id.matches("([a-zA-Z.-]+/)?\\d{4}(\\.\\d{4,5}|\\d{3})(v\\d+)?")
                    && !title.isEmpty()
                    && out.size() < 20) {
                  try {
                    String year = fields.getOrDefault("published", "").split("-")[0];
                    out.add(
                        new JSONObject()
                            .put("id", "arxiv:" + id)
                            .put("title", title)
                            .put("doi", doi(fields.getOrDefault("doi", "")))
                            .put("landingUrl", "https://arxiv.org/abs/" + id)
                            .put("pdfUrl", "https://arxiv.org/pdf/" + id)
                            .put("authors", String.join(", ", names))
                            .put("venue", fields.getOrDefault("journal_ref", "arXiv"))
                            .put("year", year.matches("\\d{4}") ? Integer.parseInt(year) : 0)
                            .put("cited", -1)
                            .put("abstract", fields.getOrDefault("summary", "")));
                  } catch (JSONException e) {
                    throw new SAXException(e);
                  }
                }
                fields = null;
              }
            });
    return out;
  }

  static Results search(String query, String issn, int source, int year, int order, Service service)
      throws Exception {
    String q = trim(query, 400), doi = doi(q);
    if ((q.isEmpty() && issn.isEmpty())
        || (!issn.isEmpty() && !issn.matches("\\d{4}-\\d{3}[\\dX]")))
      throw new IllegalArgumentException();
    Results result = new Results();
    Map<String, JSONObject> merged = new LinkedHashMap<>();
    for (int i = 1; i <= 2; i++) {
      if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
      if (source != 0 && source != i) continue;
      if (i == 2 && !issn.isEmpty()) continue;
      String label = i == 1 ? "OpenAlex" : "arXiv";
      try {
        List<JSONObject> rows;
        if (i == 1) {
          String url = "https://api.openalex.org/works?per_page=15";
          List<String> filters = new ArrayList<>();
          if (!issn.isEmpty()) filters.add("primary_location.source.issn:" + issn);
          if (year > 0) filters.add("from_publication_date:" + year + "-01-01");
          if (!doi.isEmpty()) filters.add("doi:" + doi);
          else if (!q.isEmpty()) url += "&search=" + enc(q);
          if (!filters.isEmpty()) url += "&filter=" + enc(String.join(",", filters));
          if (order != 0)
            url += "&sort=" + (order == 1 ? "publication_date:desc" : "cited_by_count:desc");
          rows = openalex(service.fetch(url));
        } else {
          List<String> terms = new ArrayList<>();
          for (String term : q.replaceAll("[\":()\\\\\\[\\]{}]", " ").split("\\s+"))
            if (!term.isEmpty()) terms.add("all:\"" + term + "\"");
          String statement = doi.isEmpty() ? String.join(" AND ", terms) : "doi:\"" + doi + "\"";
          if (year > 0) statement += " AND submittedDate:[" + year + "01010000 TO 210012312359]";
          rows =
              arxiv(
                  service.fetch(
                      "https://export.arxiv.org/api/query?max_results=15&sortBy="
                          + (order == 1 ? "submittedDate" : "relevance")
                          + "&sortOrder=descending&search_query="
                          + enc(statement)));
        }
        for (JSONObject row : rows) {
          if (row.optInt("year") < year || !doi.isEmpty() && !doi.equals(row.optString("doi")))
            continue;
          String key = row.optString("doi");
          if (key.isEmpty())
            key = row.getString("title").toLowerCase(Locale.ROOT).replaceAll("\\s+", "");
          JSONObject prev = merged.get(key);
          if (prev == null) merged.put(key, row);
          else
            for (String field : new String[] {"pdfUrl", "abstract"})
              if (prev.optString(field).isEmpty()) prev.put(field, row.optString(field));
        }
      } catch (Rate busy) {
        result.warnings.add(label + " 已限流，请稍后再试");
      } catch (Exception bad) {
        result.warnings.add(label + " 暂时不可用");
      }
    }
    result.papers.addAll(merged.values());
    if (order != 0) {
      String by = order == 1 ? "year" : "cited";
      result.papers.sort((a, b) -> Integer.compare(b.optInt(by), a.optInt(by)));
    }
    return result;
  }

  private static String clean(String value) {
    return value.replaceAll("[\\\\{}\\r\\n]", " ").replaceAll("([#%$&_])", "\\\\$1");
  }

  static String bibtex(JSONObject row) {
    StringBuilder b =
        new StringBuilder(
            "@article{hmail" + row.optString("id").replaceAll("[^a-zA-Z0-9]", "") + ",\n");
    for (String key : new String[] {"title", "authors", "year", "venue", "doi", "landingUrl"}) {
      String v = row.optString(key);
      if (v.isEmpty() || v.equals("0")) continue;
      String k =
          key.equals("authors")
              ? "author"
              : key.equals("landingUrl") ? "url" : key.equals("venue") ? "journal" : key;
      b.append("  ")
          .append(k)
          .append(" = {")
          .append(clean(key.equals("authors") ? v.replace(", ", " and ") : v))
          .append("},\n");
    }
    return b.append("}").toString();
  }
}
