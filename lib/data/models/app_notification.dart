import 'package:equatable/equatable.dart';

/// One row of the `notifications` collection, written by the server whenever
/// something happens to the user (an NGO replies, a check-in is approved, ...).
class AppNotification extends Equatable {
  const AppNotification({
    required this.id,
    required this.userId,
    required this.title,
    required this.body,
    required this.type,
    required this.createdAt,
    this.refId,
    this.deepLink,
    this.isRead = false,
  });

  final String id;
  final String userId;
  final String title;
  final String body;
  final String type;
  final String? refId;
  final String? deepLink;
  final bool isRead;
  final DateTime createdAt;

  AppNotification copyWith({bool? isRead}) => AppNotification(
        id: id,
        userId: userId,
        title: title,
        body: body,
        type: type,
        refId: refId,
        deepLink: deepLink,
        createdAt: createdAt,
        isRead: isRead ?? this.isRead,
      );

  factory AppNotification.fromMap(Map<String, dynamic> m) {
    String? opt(Object? v) => (v is String && v.isNotEmpty) ? v : null;
    return AppNotification(
      id: (m[r'$id'] ?? '') as String,
      userId: (m['userId'] ?? '') as String,
      title: (m['title'] ?? '') as String,
      body: (m['body'] ?? '') as String,
      type: (m['type'] ?? 'system') as String,
      refId: opt(m['refId']),
      deepLink: opt(m['deepLink']),
      isRead: m['isRead'] == true,
      createdAt: DateTime.tryParse('${m['createdAt'] ?? m[r'$createdAt'] ?? ''}')
              ?.toLocal() ??
          DateTime.now(),
    );
  }

  @override
  List<Object?> get props => [id, isRead];
}
