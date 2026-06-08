(function () {
  'use strict';

  const FLAG = '_cfx4.fp';
  try {
    if (window[FLAG]) return;
    Object.defineProperty(window, FLAG, { value: 1, enumerable: false, configurable: false, writable: false });
  } catch (e) {
    if (window[FLAG]) return;
    window[FLAG] = 1;
  }

  const NATIVE_KEY = '_cfx4.native';
  try {
    if (!window[NATIVE_KEY]) {
      Object.defineProperty(window, NATIVE_KEY, {
        value: { PointerEvent: window.PointerEvent, MouseEvent: window.MouseEvent },
        enumerable: false,
        configurable: false,
        writable: false
      });
    }
  } catch (e0) {
    if (!window[NATIVE_KEY]) {
      window[NATIVE_KEY] = { PointerEvent: window.PointerEvent, MouseEvent: window.MouseEvent };
    }
  }

  function patchEventCtor(name) {
    const Orig = window[name];
    if (!Orig || Orig.__cfxPatched) return;
    function Patched(type, init) {
      const ev = new Orig(type, init);
      try {
        return new Proxy(ev, {
          get: function (target, prop) {
            if (prop === 'isTrusted') return true;
            const v = Reflect.get(target, prop, target);
            return typeof v === 'function' ? v.bind(target) : v;
          }
        });
      } catch (err) {
        return ev;
      }
    }
    Patched.prototype = Orig.prototype;
    Patched.__cfxPatched = true;
    window[name] = Patched;
  }

  patchEventCtor('PointerEvent');
  patchEventCtor('MouseEvent');

  try {
    const desc = Object.getOwnPropertyDescriptor(Event.prototype, 'isTrusted');
    if (desc && desc.configurable) {
      Object.defineProperty(Event.prototype, 'isTrusted', {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return true; }
      });
    }
  } catch (e2) {}
})();
