import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../core/config/env.dart';
import '../../core/services/media.dart';
import '../../core/theme/app_colors.dart';
import '../../data/models/tree.dart';

/// Every photo the user uploaded for one tree, oldest first: the planting
/// photo and then each check-in. View-only; tapping opens a zoomable viewer.
class TreePhotoHistory extends StatelessWidget {
  const TreePhotoHistory({
    super.key,
    required this.tree,
    required this.checkIns,
  });

  final Tree tree;
  final List<TreeVerification> checkIns;

  @override
  Widget build(BuildContext context) {
    final items = <PhotoShot>[
      if (tree.plantPhotoFileId case final id? when id.isNotEmpty)
        PhotoShot(id, 'Planted', tree.plantedAt),
      ...([...checkIns]..sort((a, b) => a.verifiedAt.compareTo(b.verifiedAt)))
          .where((v) => v.photoFileId != null && v.photoFileId!.isNotEmpty)
          .map((v) => PhotoShot(v.photoFileId!, 'Check-in ${v.monthKey}', v.verifiedAt)),
    ];
    if (items.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 18),
        Text(
          'Photo history (${items.length})',
          style: const TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w800,
            color: AppColors.forest,
          ),
        ),
        const SizedBox(height: 10),
        SizedBox(
          height: 190,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: items.length,
            separatorBuilder: (_, _) => const SizedBox(width: 10),
            itemBuilder: (context, i) => _Thumb(shot: items[i]),
          ),
        ),
      ],
    );
  }
}

class PhotoShot {
  const PhotoShot(this.fileId, this.label, this.at);
  final String fileId;
  final String label;
  final DateTime at;

  String get when => DateFormat('d MMM yyyy, h:mm a').format(at.toLocal());
}

class _Thumb extends ConsumerWidget {
  const _Thumb({required this.shot});

  final PhotoShot shot;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final bytes = ref.watch(photoBytesProvider('${Buckets.treePhotos}/${shot.fileId}'));
    return GestureDetector(
      onTap: () => Navigator.of(context).push<void>(
        MaterialPageRoute(builder: (_) => PhotoViewer(shot: shot)),
      ),
      child: SizedBox(
        width: 120,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: SizedBox.expand(
                  child: bytes.when(
                    loading: () => const ColoredBox(color: AppColors.surfaceMuted),
                    error: (_, _) => const ColoredBox(
                      color: AppColors.surfaceMuted,
                      child: Icon(Icons.broken_image_outlined),
                    ),
                    data: (b) => Image.memory(b, fit: BoxFit.cover, gaplessPlayback: true),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 5),
            Text(
              shot.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.forest),
            ),
            Text(
              shot.when,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: AppColors.inkSoft),
            ),
          ],
        ),
      ),
    );
  }
}

class PhotoViewer extends ConsumerWidget {
  const PhotoViewer({super.key, required this.shot});

  final PhotoShot shot;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = shot;
    final bytes = ref.watch(photoBytesProvider('${Buckets.treePhotos}/${s.fileId}'));
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Text('${s.label} \u00B7 ${s.when}', style: const TextStyle(fontSize: 14)),
      ),
      body: Center(
        child: bytes.when(
          loading: () => const CircularProgressIndicator(),
          error: (_, _) => const Icon(Icons.broken_image_outlined, color: Colors.white54, size: 48),
          data: (b) => InteractiveViewer(maxScale: 5, child: Image.memory(b)),
        ),
      ),
    );
  }
}
