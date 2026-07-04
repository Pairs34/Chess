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

  // toString override — patched constructor/getter'lar "[native code]" döndürür
  const _nativeToString = Function.prototype.toString;
  const _toStringTargets = new WeakSet();

  try {
    Object.defineProperty(Function.prototype, 'toString', {
      configurable: true,
      writable: true,
      value: function toString() {
        if (_toStringTargets.has(this)) return 'function ' + (this.name || '') + '() { [native code] }';
        return _nativeToString.call(this);
      }
    });
    // toString'in kendisi de native görünsün
    _toStringTargets.add(Function.prototype.toString);
  } catch (e1) {}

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
    // Patched constructor native görünsün
    try { _toStringTargets.add(Patched); } catch (e) {}
    window[name] = Patched;
  }

  patchEventCtor('PointerEvent');
  patchEventCtor('MouseEvent');

  try {
    const desc = Object.getOwnPropertyDescriptor(Event.prototype, 'isTrusted');
    if (desc && desc.configurable) {
      const nativeGetter = desc.get;
      function trustedGetter() { return true; }
      // getter native görünsün
      try { _toStringTargets.add(trustedGetter); } catch (e) {}
      Object.defineProperty(Event.prototype, 'isTrusted', {
        configurable: true,
        enumerable: desc.enumerable,
        get: trustedGetter
      });
    }
  } catch (e2) {}
})();
