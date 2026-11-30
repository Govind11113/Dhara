import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/utils/formatters.dart';
import '../../../data/models/app_notification.dart';
import '../../../state/notifications_controller.dart';
import '../../widgets/common.dart';
import '../trees/planting_detail_screen.dart';
import '../trees/tree_detail_screen.dart';

/// Opens whatever a notification is about. Anything unrecognised is simply
/// marked read: not every notification points somewhere.
void openNotification(BuildContext context, WidgetRef ref, AppNotification n) {
  ref.read(notificationsControllerProvider.notifier).markRead(n);
  final link = n.deepLink;
  if (link != null && link.startsWith('/planting/')) {
    PlantingDetailScreen.push(context, link.substring('/planting/'.length));
  } else if (n.type == 'verify_result' && n.refId != null) {
    TreeDetailScreen.push(context, n.refId!);
  }
}

IconData notificationIcon(String type) => switch (type) {
  'verify_result' || 'verify_due' => Icons.park_rounded,
  'credits' => Icons.eco_rounded,
  'badge' => Icons.emoji_events_rounded,
  'redemption' => Icons.redeem_rounded,
  'custody' => Icons.recycling_rounded,
  _ => Icons.notifications_rounded,
};

/// The bell for headers: an unread count that opens the inbox.
class NotificationBell extends ConsumerWidget {
  const NotificationBell({super.key, this.color = Colors.white});

  final Color color;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = ref.watch(unreadNotificationsProvider);
    return IconButton(
      tooltip: 'Notifications',
      onPressed: () => Navigator.of(context).push<void>(
        MaterialPageRoute(builder: (_) => const NotificationsScreen()),
      ),
      icon: Badge(
        isLabelVisible: unread > 0,
        label: Text(unread > 9 ? '9+' : '$unread'),
        child: Icon(Icons.notifications_rounded, color: color),
      ),
    );
  }
}

class NotificationsScreen extends ConsumerWidget {
  const NotificationsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(notificationsControllerProvider);
    final unread = ref.watch(unreadNotificationsProvider);

    return Scaffold(
      backgroundColor: AppColors.canvas,
      appBar: AppBar(
        title: const Text('Notifications'),
        actions: [
          if (unread > 0)
            TextButton(
              onPressed: () => ref
                  .read(notificationsControllerProvider.notifier)
                  .markAllRead(),
              child: const Text('Mark all read'),
            ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () =>
            ref.read(notificationsControllerProvider.notifier).refresh(),
        child: state.when(
          loading: () => const LoadingList(count: 4, height: 72),
          error: (_, _) => ListView(
            children: const [
              Padding(
                padding: EdgeInsets.all(32),
                child: Text(
                  'Could not load notifications. Pull down to retry.',
                ),
              ),
            ],
          ),
          data: (items) => items.isEmpty
              ? ListView(
                  children: const [
                    SizedBox(height: 120),
                    EmptyState(
                      emoji: '\u{1F514}',
                      title: 'Nothing yet',
                      message:
                          'Replies from the NGO, check-in results and rewards show up here.',
                    ),
                  ],
                )
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
                  itemCount: items.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 10),
                  itemBuilder: (context, i) => _Tile(item: items[i]),
                ),
        ),
      ),
    );
  }
}

class _Tile extends ConsumerWidget {
  const _Tile({required this.item});

  final AppNotification item;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: () => openNotification(context, ref, item),
      child: DharaCard(
        padding: const EdgeInsets.all(14),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            CircleAvatar(
              radius: 19,
              backgroundColor: AppColors.green.withValues(alpha: 0.12),
              child: Icon(
                notificationIcon(item.type),
                size: 19,
                color: AppColors.green,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    item.title,
                    style: TextStyle(
                      fontSize: 13.5,
                      fontWeight: item.isRead
                          ? FontWeight.w600
                          : FontWeight.w800,
                      color: AppColors.forest,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    item.body,
                    style: const TextStyle(
                      fontSize: 12.5,
                      height: 1.4,
                      color: AppColors.inkSoft,
                    ),
                  ),
                  const SizedBox(height: 5),
                  Text(
                    Fmt.relative(item.createdAt),
                    style: const TextStyle(
                      fontSize: 11,
                      color: AppColors.inkFaint,
                    ),
                  ),
                ],
              ),
            ),
            if (!item.isRead)
              Container(
                width: 9,
                height: 9,
                margin: const EdgeInsets.only(top: 4),
                decoration: const BoxDecoration(
                  color: AppColors.green,
                  shape: BoxShape.circle,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Slides a banner in from the top whenever a notification arrives while the
/// app is open. Wraps the signed-in shell.
class NotificationHost extends ConsumerStatefulWidget {
  const NotificationHost({super.key, required this.child});

  final Widget child;

  @override
  ConsumerState<NotificationHost> createState() => _NotificationHostState();
}

class _NotificationHostState extends ConsumerState<NotificationHost> {
  AppNotification? _shown;
  Timer? _hide;
  StreamSubscription<AppNotification>? _sub;

  @override
  void dispose() {
    _sub?.cancel();
    _hide?.cancel();
    super.dispose();
  }

  void _show(AppNotification n) {
    _hide?.cancel();
    setState(() => _shown = n);
    _hide = Timer(const Duration(seconds: 5), () {
      if (mounted) setState(() => _shown = null);
    });
  }

  @override
  Widget build(BuildContext context) {
    // Watching keeps the realtime subscription alive on every tab.
    ref.watch(notificationsControllerProvider);
    _sub ??= ref
        .read(notificationsControllerProvider.notifier)
        .incoming
        .listen(_show);

    final n = _shown;
    return Stack(
      children: [
        widget.child,
        Positioned(
          top: 0,
          left: 0,
          right: 0,
          child: SafeArea(
            child: AnimatedSwitcher(
              duration: const Duration(milliseconds: 280),
              transitionBuilder: (c, a) => SlideTransition(
                position: Tween(
                  begin: const Offset(0, -1),
                  end: Offset.zero,
                ).animate(a),
                child: FadeTransition(opacity: a, child: c),
              ),
              child: n == null
                  ? const SizedBox.shrink()
                  : Padding(
                      key: ValueKey(n.id),
                      padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
                      child: Material(
                        color: AppColors.forestInk,
                        elevation: 8,
                        borderRadius: BorderRadius.circular(16),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(16),
                          onTap: () {
                            setState(() => _shown = null);
                            openNotification(context, ref, n);
                          },
                          child: Padding(
                            padding: const EdgeInsets.all(14),
                            child: Row(
                              children: [
                                Icon(
                                  notificationIcon(n.type),
                                  color: AppColors.lime,
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        n.title,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontWeight: FontWeight.w800,
                                          fontSize: 14,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        n.body,
                                        maxLines: 2,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          color: Colors.white70,
                                          fontSize: 12.5,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
            ),
          ),
        ),
      ],
    );
  }
}
