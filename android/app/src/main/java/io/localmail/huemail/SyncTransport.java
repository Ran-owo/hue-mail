package io.localmail.huemail;

import java.util.*;
import org.json.JSONObject;

interface SyncTransport {
  String account();

  Page pull(String cursor) throws Exception;

  void append(JSONObject event) throws Exception;

  final class Page {
    final String cursor;
    final boolean more;
    final List<JSONObject> events = new ArrayList<>();

    Page(String cursor, boolean more) {
      this.cursor = cursor;
      this.more = more;
    }
  }
}
