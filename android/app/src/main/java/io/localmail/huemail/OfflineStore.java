package io.localmail.huemail;

import android.content.Context;
import android.security.keystore.*;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.Arrays;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

/** Per-account encrypted snapshot in no-backup storage. File IO is serialized by the caller. */
final class OfflineStore {
  final String alias;
  final AtomicFile disk;

  static String id(String account) {
    try {
      byte[] digest =
          MessageDigest.getInstance("SHA-256").digest(account.getBytes(StandardCharsets.UTF_8));
      return Base64.encodeToString(digest, Base64.NO_WRAP | Base64.NO_PADDING | Base64.URL_SAFE);
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  OfflineStore(Context c, String account) {
    this(c,account,"hmail.offline.");
  }
  OfflineStore(Context c,String account,String namespace) {
    alias = namespace + id(account);
    disk = new AtomicFile(new File(c.getNoBackupFilesDir(), alias));
  }

  KeyStore keys() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    return store;
  }

  Key key(boolean create) throws Exception {
    Key key = keys().getKey(alias, null);
    if (key != null || !create) return key;
    KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    g.init(
        new KeyGenParameterSpec.Builder(
                alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
    return g.generateKey();
  }

  void write(MailSnapshot snapshot) throws Exception {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (DataOutputStream out = new DataOutputStream(bytes)) {
      snapshot.encode(out);
    }
    writeBytes(bytes.toByteArray());
  }

  void writeBytes(byte[] plain) throws Exception {
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE, key(true));
    byte[] encoded;
    try {
      encoded = c.doFinal(plain);
    } finally {
      Arrays.fill(plain, (byte) 0);
    }
    FileOutputStream f = disk.startWrite();
    try {
      f.write(c.getIV());
      f.write(encoded);
      disk.finishWrite(f);
    } catch (Exception problem) {
      disk.failWrite(f);
      throw problem;
    }
  }

  byte[] readBytes() throws Exception {
    byte[] data = disk.readFully();
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, data, 0, 12));
    return c.doFinal(data, 12, data.length - 12);
  }

  MailSnapshot load() {
    try {
      if (!disk.getBaseFile().exists() || disk.getBaseFile().length() > 5000000)
        return new MailSnapshot();
      byte[] plain = readBytes();
      try {
        return MailSnapshot.decode(new DataInputStream(new ByteArrayInputStream(plain)));
      } finally {
        Arrays.fill(plain, (byte) 0);
      }
    } catch (Exception failure) {
      return new MailSnapshot();
    }
  }

  void clear() {
    disk.delete();
    try {
      keys().deleteEntry(alias);
    } catch (Exception ignored) {
    }
  }
}
