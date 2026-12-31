/* eslint-disable no-console -- the one sanctioned console wrapper */
/**
 * Development-only logging utility
 * Prevents console.log from appearing in production builds
 */

const isDev = import.meta.env.DEV;

export const logger = {
  debug: (message: string, ...args: unknown[]) => {
    if (isDev) {
      console.log(`[${new Date().toISOString()}] [DEBUG]`, message, ...args);
    }
  },

  info: (message: string, ...args: unknown[]) => {
    if (isDev) {
      console.info(`[${new Date().toISOString()}] [INFO]`, message, ...args);
    }
  },

  warn: (message: string, ...args: unknown[]) => {
    console.warn(`[${new Date().toISOString()}] [WARN]`, message, ...args);
  },

  error: (message: string, ...args: unknown[]) => {
    console.error(`[${new Date().toISOString()}] [ERROR]`, message, ...args);
  },

  group: (label: string) => {
    if (isDev) {
      console.group(label);
    }
  },

  groupEnd: () => {
    if (isDev) {
      console.groupEnd();
    }
  },

  time: (label: string) => {
    if (isDev) {
      console.time(label);
    }
  },

  timeEnd: (label: string) => {
    if (isDev) {
      console.timeEnd(label);
    }
  },
};
