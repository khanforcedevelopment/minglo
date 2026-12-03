/* global jest */
jest.mock('expo-secure-store', () => {
  const store = new Map();
  return {
    getItemAsync: jest.fn(async (k) => (store.has(k) ? store.get(k) : null)),
    setItemAsync: jest.fn(async (k, v) => {
      store.set(k, v);
    }),
    deleteItemAsync: jest.fn(async (k) => {
      store.delete(k);
    }),
  };
});
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));
// Lightweight Reanimated/Worklets stand-ins: component tests assert behaviour, not animation frames.
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn, ...args) => fn(...args),
  scheduleOnUI: (fn, ...args) => fn(...args),
  runOnJS: (fn) => fn,
}));
jest.mock('react-native-reanimated', () => {
  const { View, Text, ScrollView, Image } = require('react-native');
  const chain = () => {
    const proxy = new Proxy(function () {}, { get: () => proxy, apply: () => proxy });
    return proxy;
  };
  const passthrough = (v) => v;
  const Animated = { View, Text, ScrollView, Image, createAnimatedComponent: (c) => c };
  return {
    __esModule: true,
    default: Animated,
    ...Animated,
    useSharedValue: (v) => ({
      value: v,
      get() {
        return this.value;
      },
      set(n) {
        this.value = n;
      },
    }),
    useAnimatedStyle: (fn) => fn(),
    useDerivedValue: (fn) => ({ value: fn() }),
    withSpring: passthrough,
    withTiming: passthrough,
    withDelay: (_d, v) => v,
    withRepeat: passthrough,
    withSequence: (...v) => v[v.length - 1],
    interpolate: (_v, _i, o) => o[0],
    interpolateColor: (_v, _i, o) => o[0],
    Extrapolation: { CLAMP: 'clamp' },
    Easing: new Proxy({}, { get: () => () => passthrough }),
    FadeIn: chain(),
    FadeInDown: chain(),
    FadeInUp: chain(),
    FadeInRight: chain(),
    FadeOutUp: chain(),
    LinearTransition: chain(),
  };
});
