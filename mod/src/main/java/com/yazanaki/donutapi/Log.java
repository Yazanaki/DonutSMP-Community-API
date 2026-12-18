package com.yazanaki.donutapi;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

final class Log {
    private static final Logger L = LoggerFactory.getLogger("donutapi");
    private Log() {}
    static void info(String m) { L.info(m); }
    static void warn(String m) { L.warn(m); }
}
