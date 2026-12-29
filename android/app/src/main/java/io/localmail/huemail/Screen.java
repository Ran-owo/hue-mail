package io.localmail.huemail;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.*;
import android.os.*;
import android.text.*;
import android.view.*;
import android.view.animation.*;
import android.view.inputmethod.*;
import android.widget.*;
import android.window.OnBackInvokedDispatcher;

abstract class Screen extends Activity {
  static final int FULL = -1, AUTO = -2;
  static final int WHITE = 0xffffffff;
  int NAVY, SOFT, ACCENT, RED, HAIR;
  boolean dark;
  int mode; // 0 system, 1 light, 2 dark
  static final int[] DAY = {0xff12223e, 0xff485c79, 0xff1550ca, 0xffb22948, 0x1c345882};
  static final int[] NIGHT = {0xfff4f7ff, 0xffb1c1dd, 0xff91c4ff, 0xffff9cae, 0x34496992};

  int tint(int value) {
    int[] old = dark ? DAY : NIGHT, now = dark ? NIGHT : DAY;
    for (int i = 0; i < old.length; i++) if (value == old[i]) return now[i];
    return value;
  }

  void updateColors(View v) {
    if (v instanceof TextView) {
      TextView t = (TextView) v;
      t.setTextColor(tint(t.getCurrentTextColor()));
      if (t instanceof EditText) t.setHintTextColor(SOFT);
      if (t instanceof Switch) styleSwitch((Switch) t);
    }
    if (v instanceof Symbol) {
      Symbol g = (Symbol) v;
      g.ink = tint(g.ink);
      if (g.id.equals("sun") || g.id.equals("moon")) g.id = dark ? "sun" : "moon";
    }
    if (v.getBackground() instanceof ColorDrawable) {
      ColorDrawable bd = (ColorDrawable) v.getBackground();
      bd.setColor(tint(bd.getColor()));
    }
    if (v instanceof ViewGroup) {
      ViewGroup box = (ViewGroup) v;
      for (int i = 0; i < box.getChildCount(); i++) updateColors(box.getChildAt(i));
    }
    v.invalidate();
  }

  void styleSwitch(Switch v) {
    int[][] states = {{android.R.attr.state_checked}, {}};
    v.setTrackTintList(
        new android.content.res.ColorStateList(
            states, new int[] {0xff357bff, dark ? 0xff4a5771 : 0xffadbad1}));
    v.setThumbTintList(android.content.res.ColorStateList.valueOf(WHITE));
  }

  void applyMode(int next) {
    mode = next;
    boolean prior = dark;
    dark = next == 2 || (next == 0 && (getResources().getConfiguration().uiMode & 0x30) == 0x20);
    int[] pal = dark ? NIGHT : DAY;
    NAVY = pal[0];
    SOFT = pal[1];
    ACCENT = pal[2];
    RED = pal[3];
    HAIR = pal[4];
    root.setNight(dark);
    if (Build.VERSION.SDK_INT >= 30) barStyle();
    else {
      getWindow().setStatusBarColor(dark ? 0xff0e1a36 : 0xffc6eaff);
      getWindow().setNavigationBarColor(dark ? 0xff111a33 : 0xffdbeaff);
      getWindow()
          .getDecorView()
          .setSystemUiVisibility(
              dark
                  ? 0
                  : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                      | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
    }
    if (prior != dark && page != null) {
      updateColors(root);
      paletteChanged();
    }
    root.invalidate();
  }

  void paletteChanged() {}

  @android.annotation.TargetApi(30)
  void barStyle() {
    WindowInsetsController wc = getWindow().getInsetsController();
    int bits =
        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
    if (wc != null) wc.setSystemBarsAppearance(dark ? 0 : bits, bits);
  }

  @Override
  public void onConfigurationChanged(android.content.res.Configuration c) {
    super.onConfigurationChanged(c);
    if (mode == 0) applyMode(0);
  }

  void changeMode(int choice) {
    dismiss();
    getSharedPreferences("appearance", MODE_PRIVATE).edit().putInt("mode", choice).apply();
    applyMode(choice);
  }

  void modes() {
    LinearLayout l = menuSheet("外观");
    String[] texts = {"跟随系统", "日间模式", "夜间模式"}, icons = {"system", "sun", "moon"};
    for (int i = 0; i < texts.length; i++) {
      final int choice = i;
      menuRow(l, icons[i], texts[i], mode == i ? "已选择" : "", () -> changeMode(choice));
    }
  }

  Symbol appearance() {
    return tool(dark ? "sun" : "moon", "切换日间、夜间或跟随系统", this::modes);
  }

  Glass root;
  Tactile tactile;
  FrameLayout page;
  volatile FrameLayout shade;
  boolean active;

  abstract void back();

  int d(float v) {
    return Math.round(v * root.dp);
  }

  @Override
  protected void onCreate(Bundle b) {
    super.onCreate(b);
    tactile = new Tactile(this);
    root = new Glass(this);
    if (Build.VERSION.SDK_INT >= 30) edge();
    if (Build.VERSION.SDK_INT >= 33) newBack();
    page = new FrameLayout(this);
    root.addView(page, new FrameLayout.LayoutParams(FULL, FULL));
    setContentView(root);
    applyMode(getSharedPreferences("appearance", MODE_PRIVATE).getInt("mode", 0));
  }

  @android.annotation.TargetApi(30)
  void edge() {
    Window w = getWindow();
    w.setDecorFitsSystemWindows(false);
    w.setStatusBarColor(Color.TRANSPARENT);
    w.setNavigationBarColor(Color.TRANSPARENT);
    w.setNavigationBarContrastEnforced(false);
    root.setOnApplyWindowInsetsListener(
        (v, i) -> {
          android.graphics.Insets a =
              i.getInsets(
                  WindowInsets.Type.systemBars()
                      | WindowInsets.Type.ime()
                      | WindowInsets.Type.displayCutout());
          v.setPadding(a.left, a.top, a.right, a.bottom);
          return WindowInsets.CONSUMED;
        });
  }

  @android.annotation.TargetApi(33)
  void newBack() {
    getOnBackInvokedDispatcher()
        .registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
  }

  void handleBack() {
    if (shade != null) dismiss();
    else back();
  }

  @Override
  public void onBackPressed() {
    handleBack();
  }

  @Override
  protected void onResume() {
    super.onResume();
    active = true;
    root.motion = true;
    root.invalidate();
  }

  @Override
  protected void onPause() {
    active = false;
    root.motion = false;
    super.onPause();
  }

  void hideKeys() {
    View f = getCurrentFocus();
    if (f != null) {
      getSystemService(InputMethodManager.class).hideSoftInputFromWindow(f.getWindowToken(), 0);
      f.clearFocus();
    }
  }

  void toast(String s) {
    Toast.makeText(this, s, Toast.LENGTH_SHORT).show();
  }

  LinearLayout stack(boolean horizontal) {
    LinearLayout l = new LinearLayout(this);
    l.setOrientation(horizontal ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
    l.setGravity(horizontal ? Gravity.CENTER_VERTICAL : Gravity.CENTER_HORIZONTAL);
    return l;
  }

  LinearLayout column() {
    return stack(false);
  }

  LinearLayout row() {
    return stack(true);
  }

  void pad(View v, int h, int top, int bottom) {
    v.setPadding(d(h), d(top), d(h), d(bottom));
  }

  int px(int n) {
    return n > 0 ? d(n) : n;
  }

  <T extends View> T add(LinearLayout target, T v, int w, int h, int top, float weight) {
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(px(w), px(h), weight);
    p.topMargin = d(top);
    target.addView(v, p);
    return v;
  }

  <T extends View> T add(LinearLayout target, T v, int w, int h) {
    return add(target, v, w, h, 0, 0);
  }

  <T extends View> T block(LinearLayout t, T v, int space) {
    return add(t, v, FULL, AUTO, space, 0);
  }

  void gap(LinearLayout t, int w) {
    add(t, new Space(this), w, 1);
  }

  void stretch(LinearLayout t) {
    add(t, new Space(this), 0, 1, 0, 1);
  }

  TextView text(String str, int sp, int color, boolean bold) {
    TextView v = new TextView(this);
    v.setText(str);
    v.setTextSize(sp);
    v.setTextColor(color);
    v.setIncludeFontPadding(false);
    v.setGravity(Gravity.CENTER_VERTICAL);
    if (bold) v.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
    v.setLineSpacing(d(3), 1);
    return v;
  }

  TextView center(String str, int sp, int color, boolean bold) {
    TextView v = text(str, sp, color, bold);
    v.setGravity(Gravity.CENTER);
    return v;
  }

  TextView one(String str, int sp, int color, boolean bold) {
    TextView v = text(str, sp, color, bold);
    v.setSingleLine();
    v.setEllipsize(TextUtils.TruncateAt.END);
    return v;
  }

  EditText field(String hint, int type) {
    EditText e = new EditText(this);
    e.setBackground(null);
    e.setPadding(0, 0, 0, 0);
    e.setTextSize(16);
    e.setTextColor(NAVY);
    e.setHintTextColor(SOFT);
    e.setHint(hint);
    e.setSingleLine();
    e.setInputType(type);
    e.setSaveEnabled(false);
    e.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING | EditorInfo.IME_ACTION_DONE);
    return e;
  }

  void tap(View v, Runnable action) {
    v.setFocusable(true);
    v.setOnClickListener(q -> action.run());
    v.setOnTouchListener(new Press(v, false));
  }

  TextView action(String str, boolean primary, Runnable run) {
    TextView v = center(str, 16, primary ? WHITE : ACCENT, true);
    root.coat(v, 26, primary ? Glass.BLUE : Glass.LIGHT);
    v.setMinHeight(d(52));
    pad(v, 12, 10, 10);
    tap(v, run);
    return v;
  }

  Symbol glyph(String id) {
    return new Symbol(this, id, SOFT);
  }

  Symbol tool(String id, String desc, Runnable run) {
    Symbol icon = new Symbol(this, id, NAVY);
    icon.setContentDescription(desc);
    root.coat(icon, 23, Glass.CHIP);
    tap(icon, run);
    return icon;
  }

  int width(int max, int sides) {
    return Math.max(
        208, Math.min(max, getResources().getConfiguration().screenWidthDp - sides * 2));
  }

  ScrollView scroll(View contents) {
    ScrollView v = new ScrollView(this);
    v.setFillViewport(true);
    v.setVerticalScrollBarEnabled(false);
    v.addView(contents, new FrameLayout.LayoutParams(FULL, AUTO));
    return v;
  }

  void show(View body) {
    dismiss();
    hideKeys();
    page.removeAllViews();
    page.addView(body, new FrameLayout.LayoutParams(FULL, FULL));
    rise(body, 15);
  }

  void rise(View v, int h) {
    v.setTranslationY(d(h));
    v.setAlpha(.15f);
    v.animate()
        .translationY(0)
        .alpha(1)
        .setDuration(295)
        .setInterpolator(new DecelerateInterpolator(1.8f))
        .start();
  }

  void sheet(String heading, String content, String extra, Runnable run) {
    LinearLayout section = menuSheet(heading);
    TextView desc = block(section, text(content, 15, SOFT, false), 12);
    desc.setLineSpacing(d(5), 1);
    desc.setTextIsSelectable(true);
    if (run != null)
      block(
          section,
          action(
              extra,
              true,
              () -> {
                dismiss();
                run.run();
              }),
          20);
  }

  void menuRow(LinearLayout section, String icon, String label, String note, Runnable command) {
    LinearLayout line = block(section, row(), 5);
    pad(line, 10, 1, 1);
    root.coat(line, 17, Glass.LIGHT);
    add(line, new Symbol(this, icon, ACCENT), 25, 50);
    gap(line, 13);
    add(line, one(label, 16, NAVY, false), 0, AUTO, 0, 1);
    if (!note.isEmpty()) add(line, one(note, 13, ACCENT, true), AUTO, AUTO);
    else add(line, glyph("next"), 19, 20);
    tap(
        line,
        () -> {
          dismiss();
          command.run();
        });
  }

  LinearLayout menuSheet(String heading) {
    dismiss();
    hideKeys();
    shade = new FrameLayout(this);
    shade.setBackgroundColor(dark ? 0x8201081b : 0x42173665);
    shade.setOnClickListener(v -> dismiss());
    LinearLayout section = column();
    section.setClickable(true);
    root.coat(section, 32, Glass.PAPER);
    pad(section, 22, 20, 20);
    LinearLayout head = block(section, row(), 0);
    add(head, text(heading, 21, NAVY, true), 0, AUTO, 0, 1);
    add(head, tool("close", "关闭", this::dismiss), 44, 44);
    LinearLayout holder = column();
    holder.setGravity(Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
    holder.setOnClickListener(v -> dismiss());
    pad(holder, 0, 12, 16);
    add(holder, section, width(450, 13), AUTO);
    shade.addView(scroll(holder), new FrameLayout.LayoutParams(FULL, FULL));
    page.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
    if (Build.VERSION.SDK_INT >= 31) setBlur(true);
    root.addView(shade, new FrameLayout.LayoutParams(FULL, FULL));
    rise(section, 32);
    return section;
  }

  @android.annotation.TargetApi(31)
  void setBlur(boolean yes) {
    page.setRenderEffect(
        yes ? RenderEffect.createBlurEffect(d(12), d(12), Shader.TileMode.CLAMP) : null);
  }

  void dismiss() {
    if (shade == null) return;
    if (Build.VERSION.SDK_INT >= 31) setBlur(false);
    page.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    root.removeView(shade);
    shade = null;
  }
}
