package io.localmail.huemail;

import android.os.Build;
import android.os.SystemClock;
import android.view.HapticFeedbackConstants;
import android.view.View;

/** Uses platform feedback so the user's Android touch settings take priority. */
final class Tactile {
  private long previous = -1000;
  boolean enabled;

  Tactile(Screen owner) {
    enabled = owner.getSharedPreferences("appearance", 0).getBoolean("touchFeedback", true);
  }

  void tick(View anchor, boolean detent) {
    long now = SystemClock.uptimeMillis();
    if (!enabled || !anchor.isHapticFeedbackEnabled() || !anchor.isAttachedToWindow()
        || now - previous < (detent ? 55 : 38)) return;
    int effect=HapticFeedbackConstants.CLOCK_TICK;
    if (Build.VERSION.SDK_INT>=34)
      effect=detent?HapticFeedbackConstants.SEGMENT_FREQUENT_TICK:HapticFeedbackConstants.SEGMENT_TICK;
    else if(Build.VERSION.SDK_INT>=27 && !detent) effect=HapticFeedbackConstants.KEYBOARD_TAP;
    if (anchor.performHapticFeedback(effect)) previous=now;
  }
}
