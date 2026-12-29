package io.localmail.huemail;

import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;

final class Vault {
  private final String ID;
  private final SharedPreferences storage;

  Vault(Context c) {
    this(c, "account", "huemail.local.v1");
  }

  Vault(Context c, String file, String alias) {
    ID = alias;
    storage = c.getSharedPreferences(file, Context.MODE_PRIVATE);
  }

  private KeyStore ks() throws Exception {
    KeyStore s = KeyStore.getInstance("AndroidKeyStore");
    s.load(null);
    return s;
  }

  void save(String email, String secret) throws Exception {
    List<String[]> list = accounts();
    list.removeIf(pair -> pair[0].equalsIgnoreCase(email));
    list.add(0, new String[] {email, secret});
    write(list);
  }

  void remove(String email) {
    List<String[]> list = accounts();
    if (!list.removeIf(pair -> pair[0].equalsIgnoreCase(email))) return;
    if (list.isEmpty()) {
      clear();
      return;
    }
    try {
      write(list);
    } catch (Exception e) {
      clear();
    }
  }

  void write(List<String[]> list) throws Exception {
    JSONArray saved = new JSONArray();
    for (String[] pair : list) saved.put(new JSONArray().put(pair[0]).put(pair[1]));

    KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    gen.init(
        new KeyGenParameterSpec.Builder(
                ID, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    java.security.Key key = ks().getKey(ID, null);
    c.init(Cipher.ENCRYPT_MODE, key == null ? gen.generateKey() : key);
    byte[] message = saved.toString().getBytes(StandardCharsets.UTF_8);
    try {
      byte[] encrypted = c.doFinal(message);
      storage
          .edit()
          .putString("data", Base64.encodeToString(encrypted, Base64.NO_WRAP))
          .putString("iv", Base64.encodeToString(c.getIV(), Base64.NO_WRAP))
          .apply();
    } finally {
      Arrays.fill(message, (byte) 0);
    }
  }

  List<String[]> accounts() {
    List<String[]> found = new ArrayList<>();
    if (!storage.contains("data")) return found;
    try {
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      byte[] iv = Base64.decode(storage.getString("iv", ""), Base64.NO_WRAP);
      c.init(Cipher.DECRYPT_MODE, ks().getKey(ID, null), new GCMParameterSpec(128, iv));
      byte[] plain = c.doFinal(Base64.decode(storage.getString("data", ""), Base64.NO_WRAP));
      try {
        String json = new String(plain, StandardCharsets.UTF_8);
        if (json.startsWith("[")) {
          JSONArray items = new JSONArray(json);
          for (int i = 0; i < items.length(); i++) {
            JSONArray row = items.getJSONArray(i);
            if (!Mailbox.address(row.getString(0)).isEmpty())
              found.add(new String[] {row.getString(0), row.getString(1)});
          }
        } else {
          String[] pair = json.split("\n", 2);
          if (pair.length == 2 && !Mailbox.address(pair[0]).isEmpty()) found.add(pair);
        }
        return found;
      } finally {
        Arrays.fill(plain, (byte) 0);
      }
    } catch (Exception ignored) {
    }
    return found;
  }

  void clear() {
    storage.edit().clear().apply();
    try {
      ks().deleteEntry(ID);
    } catch (Exception ignored) {
    }
  }
}
