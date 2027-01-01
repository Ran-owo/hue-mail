package io.localmail.huemail;

import android.view.Choreographer;
import java.util.function.LongSupplier;

/** Damped spring driven by display vsync. Retargeting keeps the current velocity. */
final class Spring implements Choreographer.FrameCallback {
  interface Step {
    void at(float value);
  }

  private static final float SLICE = 1 / 240f, LONGEST_FRAME = 1 / 20f;

  private final Step step;
  private final LongSupplier clock;
  private final float rest;
  private float stiffness, damping;
  private long last;
  private boolean running;
  private Runnable end;
  float value, velocity, target;

  /** @param rest distance from the target that counts as settled, in units of the value. */
  Spring(float stiffness, float ratio, float rest, Step step) {
    this(stiffness, ratio, rest, step, System::nanoTime);
  }

  // An injectable time source lets the same event stream run at multiple vsync rates in tests.
  Spring(float stiffness, float ratio, float rest, Step step, LongSupplier clock) {
    this.clock = clock;
    this.step = step;
    this.rest = rest;
    tune(stiffness, ratio);
  }

  void tune(float k, float ratio) {
    if (running) advance(clock.getAsLong());
    stiffness = k;
    damping = 2 * ratio * (float) Math.sqrt(k);
  }

  void press(boolean down, boolean cancel, boolean animate) {
    if (down) tune(1180, .84f);
    else if (cancel) tune(760, 1f);
    else tune(510, .51f);
    to(down ? 1 : 0, animate);
  }

  boolean running() {
    return running;
  }

  void snap(float v) {
    stop();
    value = target = v;
    velocity = 0;
    step.at(v);
  }

  /** Stops where it is and drops any pending completion callback. */
  void stop() {
    if (running) Choreographer.getInstance().removeFrameCallback(this);
    running = false;
    end = null;
  }

  void to(float goal, boolean animate) {
    retarget(goal, 0, true, animate, null);
  }

  void to(float goal, float speed, boolean animate, Runnable done) {
    retarget(goal, speed, false, animate, done);
  }

  private void retarget(float goal, float speed, boolean keepSpeed, boolean animate, Runnable done) {
    if (!animate) {
      snap(goal);
      if (done != null) done.run();
      return;
    }
    // Finish the previous segment at the event, even if the event falls between two vsyncs.
    long now = clock.getAsLong();
    if (running) advance(now);
    target = goal;
    if (!keepSpeed) velocity = speed;
    end = done;
    if (running) return;
    running = true;
    last = now;
    Choreographer.getInstance().postFrameCallback(this);
  }

  private float acceleration(float x, float v) {
    return stiffness * (target - x) - damping * v;
  }

  // A callback in the current frame may be stamped slightly earlier than the input event.
  // Integrate only forward. Retain the 50 ms stall cap and use small fourth-order steps.
  private void advance(long now) {
    if (now <= last) return;
    float left = Math.min(LONGEST_FRAME, (now - last) / 1e9f);
    last = now;
    while (left > 0) {
      float dt = Math.min(SLICE, left), half = dt * .5f;
      float v1 = velocity, a1 = acceleration(value, v1);
      float v2 = v1 + half * a1, a2 = acceleration(value + half * v1, v2);
      float v3 = v1 + half * a2, a3 = acceleration(value + half * v2, v3);
      float v4 = v1 + dt * a3, a4 = acceleration(value + dt * v3, v4);
      value += (dt / 6) * (v1 + 2 * (v2 + v3) + v4);
      velocity += (dt / 6) * (a1 + 2 * (a2 + a3) + a4);
      left -= dt;
    }
  }

  @Override
  public void doFrame(long now) {
    if (!running) return;
    advance(now);
    if (Math.abs(target - value) < rest && Math.abs(velocity) < rest * 12) {
      running = false;
      value = target;
      velocity = 0;
      Runnable done = end;
      end = null;
      step.at(value);
      if (done != null) done.run();
      return;
    }
    Choreographer.getInstance().postFrameCallback(this);
    step.at(value);
  }
}
