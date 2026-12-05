import 'dart:js_interop';

@JS('window.localStorage')
external _Storage get _storage;

extension type _Storage(JSObject _) implements JSObject {
  external JSString? getItem(JSString key);
  external void setItem(JSString key, JSString value);
}

Future<bool> read(String key) async {
  try {
    return _storage.getItem(key.toJS)?.toDart == 'true';
  } catch (_) {
    return false;
  }
}

Future<bool> accept(String key) async {
  try {
    _storage.setItem(key.toJS, 'true'.toJS);
    return true;
  } catch (_) {
    return false;
  }
}
