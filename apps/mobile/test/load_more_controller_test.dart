import 'dart:async';
import 'package:flutter/material.dart';
import 'package:driver_app/core/widgets/visible_rows.dart';
import 'package:driver_app/core/application/load_more_controller.dart';
import 'package:flutter_test/flutter_test.dart';

typedef Row = ({String id, int amount});
const a = (id: '1', amount: 100);
const b = (id: '2', amount: 100);
const c = (id: '3', amount: 100);

class Reads {
  final pages = <int>[];
  final pending = <Completer<RowsPage<Row>>>[];
  final cancelled = <int>[];
  late final controller = LoadMoreController<Row>(
    identity: (r) => r.id,
    read: (page) {
      final index = pending.length;
      pages.add(page);
      final gate = Completer<RowsPage<Row>>();
      pending.add(gate);
      return (result: gate.future, cancel: () => cancelled.add(index));
    },
  );
  Future<void> complete(int index, List<Row> rows, {bool next = true}) async {
    pending[index].complete((items: rows, hasNext: next));
    await Future<void>.delayed(Duration.zero);
  }
}

void main() {
  testWidgets(
    'background append resumes with rows and enabled load more without refetch',
    (tester) async {
      final f = Reads();
      addTearDown(f.controller.dispose);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpWidget(
        MaterialApp(
          home: VisibleRows<Row>(
            controller: f.controller,
            builder: (context, rows) => Column(
              children: [
                for (final row in rows.items) Text(row.id),
                if (rows.loading) const CircularProgressIndicator(),
                ElevatedButton(
                  onPressed: rows.loading ? null : rows.loadMore,
                  child: const Text('Load more'),
                ),
              ],
            ),
          ),
        ),
      );
      f.pending[0].complete((items: [a, b], hasNext: true));
      await tester.pump();
      await tester.tap(find.text('Load more'));
      await tester.pump();
      expect(f.pages, [1, 2]);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(f.pages, [1, 2]);
      expect(f.cancelled, [1]);
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(
        tester.widget<ElevatedButton>(find.byType(ElevatedButton)).onPressed,
        isNotNull,
      );
      expect(f.controller.items, [a, b]);
      f.pending[1].complete((items: [c], hasNext: true));
      await tester.pump();
      expect(f.controller.items, [a, b]);
      await tester.tap(find.text('Load more'));
      expect(f.pages, [1, 2, 2]);
      f.pending[2].complete((items: [c], hasNext: false));
      await tester.pump();
      expect(f.controller.items, [a, b, c]);
      expect(find.text('3'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );
  test(
    'append canonical identities, retain distinct equal transactions, manual one-page and end',
    () async {
      final f = Reads();
      addTearDown(f.controller.dispose);
      f.controller.setVisible(true);
      await f.complete(0, [a, b]);
      expect(f.pages, [1]);
      final more = f.controller.loadMore();
      await f.controller.loadMore();
      expect(f.pages, [1, 2]);
      expect(f.controller.items, [a, b]);
      await f.complete(1, [b, c], next: false);
      await more;
      expect(f.controller.items, [a, b, c]);
      await f.controller.loadMore();
      expect(f.pages, [1, 2]);
    },
  );
  test(
    'append failure preserves rows, retries same page; refresh keeps old until success and cancels late append',
    () async {
      final f = Reads();
      addTearDown(f.controller.dispose);
      f.controller.setVisible(true);
      await f.complete(0, [a]);
      final append = f.controller.loadMore();
      f.pending[1].completeError(StateError('network'));
      await append;
      expect(f.controller.items, [a]);
      expect(f.controller.failed, true);
      final retry = f.controller.retry();
      expect(f.pages, [1, 2, 2]);
      await f.complete(2, [b]);
      await retry;
      final late = f.controller.loadMore();
      final refresh = f.controller.refresh();
      expect(f.pages, [1, 2, 2, 3, 1]);
      expect(f.cancelled, contains(3));
      expect(f.controller.items, [a, b]);
      await f.complete(3, [c]);
      await late;
      expect(f.controller.items, [a, b]);
      f.pending[4].completeError(StateError('refresh network'));
      await refresh;
      expect(f.controller.items, [a, b]);
      final retryRefresh = f.controller.retry();
      expect(f.pages.last, 1);
      await f.complete(5, [c], next: false);
      await retryRefresh;
      expect(f.controller.items, [c]);
    },
  );
  test(
    'hidden/disposed generations cancel and drop late rows; reopen starts page one',
    () async {
      final f = Reads();
      f.controller.setVisible(true);
      f.controller.setVisible(false);
      expect(f.cancelled, [0]);
      await f.complete(0, [a]);
      expect(f.controller.items, isEmpty);
      f.controller.setVisible(true);
      expect(f.pages, [1, 1]);
      await f.complete(1, [b]);
      final pending = f.controller.loadMore();
      f.controller.dispose();
      expect(f.cancelled, [0, 2]);
      await f.complete(2, [c]);
      await pending;
      expect(f.controller.items, [b]);
    },
  );
  test(
    'empty server page remains manual when total has next, then stops at end',
    () async {
      final f = Reads();
      addTearDown(f.controller.dispose);
      f.controller.setVisible(true);
      await f.complete(0, []);
      expect(f.pages, [1]);
      expect(f.controller.hasNext, true);
      final read = f.controller.loadMore();
      await f.complete(1, [], next: false);
      await read;
      expect(f.controller.items, isEmpty);
      expect(f.controller.hasNext, false);
    },
  );
  test(
    'read-only overlay return retains accumulated rows and page without refresh',
    () async {
      final f = Reads();
      addTearDown(f.controller.dispose);
      f.controller.setVisible(true);
      await f.complete(0, [a]);
      final more = f.controller.loadMore();
      await f.complete(1, [b]);
      await more;
      f.controller.setVisible(false);
      f.controller.setVisible(true);
      expect(f.pages, [1, 2]);
      expect(f.controller.items, [a, b]);
      final next = f.controller.loadMore();
      expect(f.pages, [1, 2, 3]);
      await f.complete(2, [c], next: false);
      await next;
      expect(f.controller.items, [a, b, c]);
    },
  );
}
