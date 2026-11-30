import 'package:dhara/data/models/app_notification.dart';
import 'package:dhara/state/notifications_controller.dart';
import 'package:dhara/ui/screens/notifications/notifications_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

class _Fake extends NotificationsController {
  _Fake(this.items);
  final List<AppNotification> items;
  final read = <String>[];

  @override
  Future<List<AppNotification>> build() async => items;

  @override
  Future<void> markRead(AppNotification n) async {
    read.add(n.id);
    state = AsyncData([
      for (final x in state.value!) x.id == n.id ? x.copyWith(isRead: true) : x,
    ]);
  }
}

AppNotification _n(String id, {bool read = false, String title = 'Hi'}) =>
    AppNotification(
      id: id,
      userId: 'u',
      title: title,
      body: 'body $id',
      type: 'system',
      createdAt: DateTime.now(),
      isRead: read,
    );

void main() {
  test('fromMap reads the server fields and tolerates blanks', () {
    final n = AppNotification.fromMap({
      r'$id': 'a',
      'userId': 'u',
      'title': 'Planting confirmed',
      'body': 'b',
      'type': 'system',
      'refId': '',
      'deepLink': '/planting/p1',
      'isRead': false,
      'createdAt': '2026-11-28T10:00:00.000Z',
    });
    expect(n.refId, isNull);
    expect(n.deepLink, '/planting/p1');
    expect(n.isRead, isFalse);
  });

  testWidgets('inbox lists notifications and marks one read on tap', (t) async {
    final fake = _Fake([_n('1', title: 'NGO replied'), _n('2', read: true)]);
    await t.pumpWidget(ProviderScope(
      overrides: [notificationsControllerProvider.overrideWith(() => fake)],
      child: const MaterialApp(home: NotificationsScreen()),
    ));
    await t.pumpAndSettle();

    expect(find.text('NGO replied'), findsOneWidget);
    expect(find.text('Mark all read'), findsOneWidget);

    await t.tap(find.text('NGO replied'));
    await t.pumpAndSettle();
    expect(fake.read, ['1']);
    expect(find.text('Mark all read'), findsNothing);
  });

  testWidgets('empty inbox says so', (t) async {
    await t.pumpWidget(ProviderScope(
      overrides: [notificationsControllerProvider.overrideWith(() => _Fake([]))],
      child: const MaterialApp(home: NotificationsScreen()),
    ));
    await t.pumpAndSettle();
    expect(find.text('Nothing yet'), findsOneWidget);
  });
}
