package io.localmail.huemail;

import android.animation.ValueAnimator;
import android.os.SystemClock;
import android.view.*;
import android.view.animation.*;

/** Short, finger-centred press with a single damped rebound. */
final class Press implements View.OnTouchListener {
  private final View view;
  private final boolean row;
  private final float density;
  private final int slop;
  private long started;
  private ValueAnimator animator;
  private float compression, sx, sy;
  private boolean holding;
  private final Runnable release = () -> animate(0, false);

  Press(View v, boolean line) {
    view = v;
    row = line;
    density = v.getResources().getDisplayMetrics().density;
    slop = ViewConfiguration.get(v.getContext()).getScaledTouchSlop();
  }

  void set(float value) {
    compression = value;
    boolean wide = view.getWidth() > view.getHeight() * 2;
    float hor = row ? .016f : wide ? .035f : .083f;
    float vert = row ? .038f : wide ? .087f : .10f;
    view.setScaleX(1 - value * hor);
    view.setScaleY(1 - value * vert);
    view.setTranslationY(density * value * (row ? .85f : 1.45f));
    view.setTranslationZ(-Math.min(view.getElevation(), density * 3f) * value);
    if (view.getBackground() != null)
      view.getBackground().setLevel(Math.max(0, Math.round(10000 * value)));
  }

  void animate(float end, boolean cancel) {
    if (animator != null) animator.cancel();
    if (!ValueAnimator.areAnimatorsEnabled()) {
      set(0);
      return;
    }
    animator = ValueAnimator.ofFloat(compression, end);
    animator.setDuration(end > 0 ? 84 : cancel ? 130 : 334);
    if (end > 0 || cancel) animator.setInterpolator(new DecelerateInterpolator(1.4f));
    else
      animator.setInterpolator(
          t ->
              t >= 1
                  ? 1f
                  : (float)
                      (1
                          - Math.exp(-6.1 * t)
                              * (Math.cos(10.65 * t) + .573 * Math.sin(10.65 * t))));
    animator.addUpdateListener(a -> set((float) a.getAnimatedValue()));
    animator.start();
  }

  void reset() {
    holding = false;
    view.removeCallbacks(release);
    if (animator != null) animator.cancel();
    set(0);
  }

  @Override
  public boolean onTouch(View v, MotionEvent event) {
    int action = event.getActionMasked();
    if (action == MotionEvent.ACTION_DOWN) {
      v.removeCallbacks(release);
      started = SystemClock.uptimeMillis();
      holding = true;
      sx = event.getX();
      sy = event.getY();
      v.setPivotX(v.getWidth() * .5f + (sx - v.getWidth() * .5f) * (row ? .24f : .42f));
      v.setPivotY(v.getHeight() * .55f);
      if (v.getBackground() != null) v.getBackground().setHotspot(sx, sy);
      animate(1, false);
    } else if (holding
        && (action == MotionEvent.ACTION_CANCEL
            || action == MotionEvent.ACTION_MOVE
                && (Math.abs(sx - event.getX()) > slop * 1.8f
                    || Math.abs(sy - event.getY()) > slop * 1.8f))) {
      holding = false;
      animate(0, true);
    } else if (holding && action == MotionEvent.ACTION_UP) {
      holding = false;
      if (!row && v.isHapticFeedbackEnabled())
        v.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
      v.postDelayed(release, Math.max(0, 68 - (SystemClock.uptimeMillis() - started)));
    }
    return false;
  }
}
