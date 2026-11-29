import 'package:flutter/foundation.dart';

typedef RowsPage<T> = ({List<T> items, bool hasNext});
typedef RowsRead<T> = ({Future<RowsPage<T>> result, void Function() cancel});

// One visible, owned list; no prefetch or retained account cache.
class LoadMoreController<T> extends ChangeNotifier {
  LoadMoreController({required this.read, required this.identity});
  final RowsRead<T> Function(int page) read;
  final String Function(T item) identity;
  List<T> items = const [];
  bool loading = false;
  bool failed = false;
  bool hasNext = false;
  bool loaded = false;
  int _page = 0;
  int _failedPage = 1;
  int _generation = 0;
  bool _visible = false;
  bool _disposed = false;
  void Function()? _cancel;

  void setVisible(bool visible) {
    if (_disposed || _visible == visible) return;
    _visible = visible;
    _cancelRead();
    if (visible && !loaded) refresh();
  }

  void _cancelRead() {
    ++_generation;
    _cancel?.call();
    _cancel = null;
    loading = false;
  }

  Future<void> refresh() async {
    if (!_visible || _disposed) return;
    _cancelRead();
    await _load(1);
  }

  Future<void> loadMore() async {
    if (loading || failed || !hasNext || !loaded) return;
    await _load(_page + 1);
  }

  Future<void> retry() async {
    if (!failed || loading) return;
    await _load(_failedPage);
  }

  Future<void> _load(int page) async {
    if (!_visible || _disposed || loading) return;
    final generation = ++_generation;
    loading = true;
    failed = false;
    notifyListeners();
    try {
      final request = read(page);
      _cancel = request.cancel;
      final next = await request.result;
      if (_disposed || !_visible || generation != _generation) return;
      final rows = page == 1 ? <T>[] : [...items];
      final ids = rows.map(identity).toSet();
      for (final item in next.items) {
        if (ids.add(identity(item))) rows.add(item);
      }
      items = List.unmodifiable(rows);
      loaded = true;
      _page = page;
      hasNext = next.hasNext;
    } catch (_) {
      if (_disposed || !_visible || generation != _generation) return;
      failed = true;
      _failedPage = page;
    } finally {
      if (!_disposed && _visible && generation == _generation) {
        loading = false;
        _cancel = null;
        notifyListeners();
      }
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _visible = false;
    _cancelRead();
    super.dispose();
  }
}
