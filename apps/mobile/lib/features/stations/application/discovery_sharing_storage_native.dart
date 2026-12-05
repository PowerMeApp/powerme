import 'dart:async';
import 'package:flutter/services.dart';

const _channel = MethodChannel('powerme/discovery_sharing');

Future<bool> read(String key) => _call('read', key);
Future<bool> accept(String key) => _call('accept', key);

Future<bool> _call(String method, String key) async {
  try {
    return await _channel
            .invokeMethod<bool>(method, key)
            .timeout(const Duration(seconds: 2), onTimeout: () => false) ==
        true;
  } on MissingPluginException {
    return false;
  } on PlatformException {
    return false;
  }
}
