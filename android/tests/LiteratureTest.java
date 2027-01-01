package io.localmail.huemail;

import org.json.*;

final class LiteratureTest {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  public static void main(String[] args) throws Exception {
    String ax =
        "<feed xmlns=\"http://www.w3.org/2005/Atom\""
            + " xmlns:arxiv=\"http://arxiv.org/schemas/atom\"><entry><title>PV &amp;"
            + " BESS</title><author><name>Author</name></author><summary>Abstract</summary>"
            + "<published>2025-01-01</published><arxiv:doi>10.1234/ABC</arxiv:doi><id>http://arxiv.org/abs/2501.01234v2</id></entry></feed>";
    String oa =
        "{\"results\":[{\"id\":\"https://openalex.org/W1\",\"title\":\"PV &"
            + " BESS\",\"publication_year\":2025,\"cited_by_count\":9,\"doi\":\"https://doi.org/10.1234/abc\",\"abstract_inverted_index\":{\"storage\":[1],\"Energy\":[0]}}]}";
    PaperFinder.Results result =
        PaperFinder.search("PV & BESS", "", 0, 2024, 1, u -> u.contains("openalex.org") ? oa : ax);
    check(result.papers.size() == 1 && result.warnings.isEmpty());
    JSONObject item = result.papers.get(0);
    check(item.getString("title").equals("PV & BESS") && item.getInt("cited") == 9);
    check(
        item.getString("abstract").equals("Energy storage")
            && item.getString("pdfUrl").endsWith("2501.01234v2"));
    check(PaperFinder.bibtex(item).contains("PV \\& BESS"));
    check(
        PaperFinder.search(
                "",
                "0306-2619",
                1,
                2026,
                0,
                u -> {
                  check(u.contains("0306-2619"));
                  return oa;
                })
            .papers
            .isEmpty());
    check(!PaperFinder.web("javascript:alert(1)") && !PaperFinder.web("https://a:b@example.org/"));
    try {
      PaperFinder.arxiv("<!DOCTYPE e><feed/>");
      throw new AssertionError();
    } catch (java.io.IOException expected) {
    }
    result =
        PaperFinder.search(
            "PV",
            "",
            0,
            0,
            0,
            u -> {
              if (u.contains("openalex.org")) throw new PaperFinder.Rate();
              return ax.replace("<arxiv:doi>10.1234/ABC</arxiv:doi>", "");
            });
    check(result.warnings.size() == 1 && result.papers.size() == 1);
    HueSync s =
        new HueSync(
            "preview@hue.edu.cn",
            new HueSync.Storage() {
              public String read() {
                return null;
              }

              public void write(String text) {}
            });
    s.bookmarkResult("测试", item);
    s.bookmark("测试", "PV & BESS", "10.1234/ABC");
    s.bookmarkResult("测试", result.papers.get(0));
    check(s.list("bookmark").size() == 2);
    System.out.println(
        "Literature search, parsing, DOI merge, BibTeX, rate limits and bookmarks passed");
  }
}
