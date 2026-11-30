import 'dart:async';

import 'package:appwrite/appwrite.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/config/env.dart';
import '../core/services/appwrite.dart';
import '../data/models/app_notification.dart';
import '../data/repository.dart';
import 'auth_controller.dart';

/// The signed-in user's notifications, newest first, kept current by a realtime
/// subscription so a new one appears without a refresh.
class NotificationsController extends AsyncNotifier<List<AppNotification>> {
  RealtimeSubscription? _sub;
  final _incoming = StreamController<AppNotification>.broadcast();

  /// Emits each notification that arrives while the app is open.
  Stream<AppNotification> get incoming => _incoming.stream;

  @override
  Future<List<AppNotification>> build() async {
    final userId = ref.watch(currentUserIdProvider);
    if (userId == null) return const [];

    ref.onDispose(() {
      _sub?.close();
    });

    _listen(userId);
    return ref.read(repositoryProvider).notifications(userId);
  }

  void _listen(String userId) {
    _sub?.close();
    try {
      final sub = ref.read(realtimeProvider).subscribe([
        'databases.${Env.databaseId}.collections.${Col.notifications}.documents',
      ]);
      _sub = sub;
      sub.stream.listen((event) {
        final payload = event.payload;
        if (payload['userId'] != userId) return;
        final item = AppNotification.fromMap(payload);
        final isCreate = event.events.any((e) => e.endsWith('.create'));
        final current = state.value ?? const <AppNotification>[];
        final index = current.indexWhere((n) => n.id == item.id);
        if (index >= 0) {
          state = AsyncData([...current]..[index] = item);
        } else if (isCreate) {
          state = AsyncData([item, ...current]);
          if (!_incoming.isClosed) _incoming.add(item);
        }
      }, onError: (_) {});
    } catch (_) {
      // Realtime is a convenience. Pull-to-refresh still works without it.
    }
  }

  Future<void> refresh() async {
    final userId = ref.read(currentUserIdProvider);
    if (userId == null) return;
    state = AsyncData(await ref.read(repositoryProvider).notifications(userId));
  }

  Future<void> markRead(AppNotification n) async {
    if (n.isRead) return;
    final current = state.value ?? const <AppNotification>[];
    state = AsyncData([
      for (final x in current) x.id == n.id ? x.copyWith(isRead: true) : x,
    ]);
    try {
      await ref.read(repositoryProvider).markNotificationRead(n.id);
    } catch (_) {
      // The local state is already right; the next refresh reconciles.
    }
  }

  Future<void> markAllRead() async {
    for (final n in [...(state.value ?? const <AppNotification>[])]) {
      await markRead(n);
    }
  }
}

final notificationsControllerProvider =
    AsyncNotifierProvider<NotificationsController, List<AppNotification>>(
  NotificationsController.new,
);

final unreadNotificationsProvider = Provider<int>((ref) {
  final list = ref.watch(notificationsControllerProvider).value ?? const [];
  return list.where((n) => !n.isRead).length;
});
