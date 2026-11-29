import 'package:flutter/material.dart';
import '../application/load_more_controller.dart';

class VisibleRows<T> extends StatefulWidget {
  const VisibleRows({
    super.key,
    required this.controller,
    required this.builder,
  });
  final LoadMoreController<T> controller;
  final Widget Function(BuildContext, LoadMoreController<T>) builder;
  @override
  State<VisibleRows<T>> createState() => _VisibleRowsState<T>();
}

class _VisibleRowsState<T> extends State<VisibleRows<T>>
    with WidgetsBindingObserver {
  bool _current = false;
  late bool _foreground;
  @override
  void initState() {
    super.initState();
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    _foreground = lifecycle == null || lifecycle == AppLifecycleState.resumed;
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _current = ModalRoute.isCurrentOf(context) ?? true;
    _sync();
  }

  @override
  void didUpdateWidget(VisibleRows<T> oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.controller, widget.controller)) {
      oldWidget.controller.setVisible(false);
      _sync();
    }
  }

  void _sync() {
    final controller = widget.controller;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && identical(controller, widget.controller)) {
        controller.setVisible(_current && _foreground);
      }
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    setState(() => _foreground = state == AppLifecycleState.resumed);
    widget.controller.setVisible(_current && _foreground);
  }

  @override
  void dispose() {
    widget.controller.setVisible(false);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: widget.controller,
    builder: (context, _) => widget.builder(context, widget.controller),
  );
}
