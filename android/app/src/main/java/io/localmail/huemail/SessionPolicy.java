package io.localmail.huemail;


/** Frontend-independent routing for cold start and session restoration. */
final class SessionPolicy {
  enum Route {
    LOGIN,
    CONNECTING,
    CACHED,
    INBOX,
    RETRY
  }

  static Route start(boolean saved, boolean cached) {
    return !saved ? Route.LOGIN : cached ? Route.CACHED : Route.CONNECTING;
  }

  static Route result(boolean accepted, boolean revoked, boolean cached) {
    if (revoked) return Route.LOGIN;
    if (accepted) return Route.INBOX;
    return cached ? Route.CACHED : Route.RETRY;
  }
}
