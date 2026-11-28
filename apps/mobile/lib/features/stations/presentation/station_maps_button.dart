import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../core/l10n/app_copy.dart';
import '../domain/map_location.dart';

class StationMapsButton extends StatefulWidget {
  const StationMapsButton({
    super.key,
    required this.destination,
    required this.copy,
    this.beforeOpen,
  });

  final MapLocation destination;
  final AppCopy copy;
  final Future<void> Function()? beforeOpen;

  @override
  State<StationMapsButton> createState() => _StationMapsButtonState();
}

class _StationMapsButtonState extends State<StationMapsButton> {
  static const _channel = MethodChannel('powerme/station_maps');
  bool _opening = false;
  bool _failed = false;

  Future<void> _open() async {
    if (_opening) return;
    setState(() {
      _opening = true;
      _failed = false;
    });
    bool opened;
    try {
      await widget.beforeOpen?.call();
      if (!mounted) return;
      opened =
          await _channel.invokeMethod<bool>('openDestination', {
            'latitude': widget.destination.latitude,
            'longitude': widget.destination.longitude,
          }) ??
          false;
    } on PlatformException {
      opened = false;
    } on MissingPluginException {
      opened = false;
    }
    if (!mounted) return;
    setState(() {
      _opening = false;
      _failed = !opened;
    });
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      OutlinedButton.icon(
        key: const Key('open-station-maps'),
        onPressed: _opening ? null : _open,
        icon: const Icon(Icons.open_in_new),
        label: Text(widget.copy.text('Mở ứng dụng bản đồ', 'Open map app')),
      ),
      if (_failed)
        Semantics(
          liveRegion: true,
          child: Text(
            widget.copy.text(
              'Không mở được ứng dụng bản đồ.',
              'Could not open the map app.',
            ),
          ),
        ),
    ],
  );
}
