package de.foxproxy.app;
class TestService { static java.util.List<String> log = new java.util.ArrayList<>(); static void update(android.content.Context c, ProxyRunner.Run r) { synchronized (log) { log.add(r.state + (r.paused ? "/pause" : "")); } } }
