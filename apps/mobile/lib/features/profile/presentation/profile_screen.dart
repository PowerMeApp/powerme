import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/app_page.dart';
import '../../../core/widgets/brand_mark.dart';
import '../../../core/widgets/flow_page.dart';
import '../application/profile_controller.dart';
import '../domain/driver_profile.dart';
import 'api_vehicle_screens.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/auth_repository.dart';
import '../../payments/application/charging_credit_controller.dart';
import '../../payments/application/payments_controller.dart';
import '../../payments/domain/charging_credit.dart';

class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key, this.apiMode = false});
  final bool apiMode;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(profileControllerProvider);
    final profile = state.profile;
    final copy = AppCopy(profile.language);
    final text = Theme.of(context).textTheme;
    if (apiMode) {
      final credit = ref.watch(chargingCreditProvider);
      final vehicle = profile.selectedVehicle;
      return AppPage(
        children: [
          Wrap(
            spacing: 16,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            alignment: WrapAlignment.spaceBetween,
            children: [
              const BrandMark(),
              Semantics(
                header: true,
                label: copy.profile,
                child: const SizedBox.shrink(),
              ),
            ],
          ),
          const SizedBox(height: 20),
          _AccountIdentity(profile: profile),
          const SizedBox(height: 16),
          LayoutBuilder(
            builder: (context, box) {
              final stacked =
                  box.maxWidth < 320 ||
                  MediaQuery.textScalerOf(context).scale(14) > 19;
              final tiles = [
                _AccountSummary(
                  icon: Icons.account_balance_wallet_outlined,
                  label: copy.text('Tín dụng sạc', 'Charging credit'),
                  accent: PowerMeColors.gold,
                  onTap: () => context.push('/credit'),
                  child: credit.when(
                    skipLoadingOnRefresh: false,
                    loading: () =>
                        Text(copy.text('Đang tải số dư…', 'Loading balance…')),
                    error: (_, _) => Text(
                      copy.text('Chưa tải được số dư', 'Balance unavailable'),
                    ),
                    data: (summary) => Text(
                      summary.status == CreditStatus.none
                          ? copy.text(
                              'Chưa có tài khoản tín dụng',
                              'No credit account yet',
                            )
                          : vnd(summary.availableVnd, copy: copy),
                      style: text.titleLarge?.copyWith(
                        color: PowerMeColors.gold,
                      ),
                    ),
                  ),
                ),
                _AccountSummary(
                  icon: Icons.directions_car_outlined,
                  label: copy.text('Xe mặc định', 'Default vehicle'),
                  accent: PowerMeColors.teal,
                  onTap: () => context.push(
                    vehicle == null ? '/vehicles' : '/vehicles/${vehicle.id}',
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        vehicle?.label ??
                            copy.text(
                              'Chưa có xe trong hồ sơ.',
                              'No vehicles yet.',
                            ),
                        style: text.titleMedium,
                      ),
                      if (vehicle?.plateNumber case final String plate) ...[
                        const SizedBox(height: 4),
                        Text(plate, style: text.bodySmall),
                      ],
                    ],
                  ),
                ),
              ];
              return stacked
                  ? Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        tiles[0],
                        const SizedBox(height: 12),
                        tiles[1],
                      ],
                    )
                  : IntrinsicHeight(
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Expanded(child: tiles[0]),
                          const SizedBox(width: 12),
                          Expanded(child: tiles[1]),
                        ],
                      ),
                    );
            },
          ),
          const SizedBox(height: 28),
          _AccountGroup(
            title: copy.text('Tài chính và điểm thưởng', 'Finance and rewards'),
            children: [
              _AccountMenu(
                label: copy.text('Tín dụng', 'Charging credit'),
                description: copy.text(
                  'Số dư và giao dịch',
                  'Balance and transactions',
                ),
                icon: Icons.account_balance_wallet_outlined,
                onTap: () => context.push('/credit'),
              ),
              _AccountMenu(
                key: const Key('open-loyalty'),
                label: copy.text('Điểm PowerMe', 'PowerMe points'),
                description: copy.text(
                  'Xem điểm và đổi khi nạp',
                  'View points and redeem on top-up',
                ),
                icon: Icons.stars_outlined,
                accent: PowerMeColors.gold,
                onTap: () => context.push('/loyalty'),
              ),
              _AccountMenu(
                label: copy.text('Lịch sử sạc', 'Charging history'),
                description: copy.text(
                  'Phiên sạc và bảng kê',
                  'Sessions and statements',
                ),
                icon: Icons.history_rounded,
                onTap: () => context.push('/history'),
              ),
            ],
          ),
          const SizedBox(height: 24),
          _AccountGroup(
            title: copy.text(
              'Phương tiện và trạm sạc',
              'Vehicles and stations',
            ),
            children: [
              _AccountMenu(
                key: vehicle == null
                    ? null
                    : Key('vehicle-detail-${vehicle.id}'),
                label: copy.text('Xe của tôi', 'My vehicles'),
                description: copy.text(
                  'Chi tiết và thông số sạc',
                  'Details and charging specifications',
                ),
                icon: Icons.directions_car_outlined,
                onTap: () => context.push(
                  vehicle == null ? '/vehicles' : '/vehicles/${vehicle.id}',
                ),
              ),
              _AccountMenu(
                key: const Key('open-vehicle-garage'),
                label: copy.text('Nhà xe của bạn', 'Your garage'),
                description: copy.text(
                  'Quản lý và đặt xe mặc định',
                  'Manage vehicles and choose a default',
                ),
                icon: Icons.garage_outlined,
                value: copy.text(
                  '${profile.vehicles.length} xe',
                  '${profile.vehicles.length} ${profile.vehicles.length == 1 ? 'vehicle' : 'vehicles'}',
                ),
                onTap: () => context.push('/vehicles'),
              ),
              _AccountMenu(
                key: const Key('add-vehicle'),
                label: copy.text('Thêm xe mới', 'Add a vehicle'),
                icon: Icons.add_rounded,
                onTap: state.canChange
                    ? () => context.push('/vehicles/new')
                    : null,
              ),
              _AccountMenu(
                key: const Key('open-discovery'),
                label: copy.text('Khám phá trạm sạc', 'Explore stations'),
                description: copy.text(
                  'Tìm trạm và xem đường đi',
                  'Find stations and view routes',
                ),
                icon: Icons.explore_outlined,
                accent: PowerMeColors.teal,
                onTap: () => context.go('/discover'),
              ),
            ],
          ),
          const SizedBox(height: 12),
          const VehicleProfileFeedback(showReload: true),
          const SizedBox(height: 24),
          _AccountGroup(
            title: copy.text('Tài khoản và bảo mật', 'Account and security'),
            children: [
              _AccountMenu(
                key: const Key('edit-profile'),
                label: copy.text('Sửa hồ sơ', 'Edit profile'),
                description: copy.text(
                  'Họ tên và số điện thoại',
                  'Name and phone number',
                ),
                icon: Icons.person_outline_rounded,
                onTap: () => context.push('/profile/edit'),
              ),
              _AccountMenu(
                key: const Key('open-account-closure'),
                label: copy.text('Đóng tài khoản', 'Close account'),
                description: copy.text(
                  'Xem điều kiện và số tiền hoàn',
                  'Review conditions and refund amounts',
                ),
                icon: Icons.person_off_outlined,
                accent: PowerMeColors.danger,
                onTap: () => context.push('/profile/close'),
              ),
            ],
          ),
          const SizedBox(height: 24),
          const _LanguageSelector(),
          const SizedBox(height: 20),
          _SignOutButton(copy: copy),
        ],
      );
    }
    final paymentState = ref.watch(paymentsControllerProvider);
    return AppPage(
      children: [
        if (paymentState.closure != null)
          InfoCard(
            children: [
              Text(
                copy.text(
                  'Đã ghi nhận yêu cầu đóng tài khoản. Phần tín dụng còn lại sẽ được kiểm tra hoàn về nguồn thanh toán.',
                  'Account closure request recorded. Remaining credit will be reviewed for refund to the payment source.',
                ),
              ),
            ],
          ),
        FailureNotice(paymentState.error),
        Text(copy.profile, style: text.headlineSmall),
        const SizedBox(height: 20),
        HeroCard(
          accent: PowerMeColors.gold,
          child: Row(
            children: [
              const CircleAvatar(
                radius: 24,
                backgroundColor: PowerMeColors.gold,
                foregroundColor: PowerMeColors.black,
                child: Icon(Icons.person_outline_rounded),
              ),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(profile.displayName, style: text.titleLarge),
                    const SizedBox(height: 4),
                    Text(
                      copy.text('Tài xế', 'Driver'),
                      style: text.bodyMedium?.copyWith(
                        color: PowerMeColors.muted,
                      ),
                    ),
                  ],
                ),
              ),
              IconButton(
                key: const Key('edit-profile'),
                tooltip: copy.text('Sửa hồ sơ', 'Edit profile'),
                onPressed: state.busy
                    ? null
                    : () => context.push('/profile/edit'),
                icon: const Icon(
                  Icons.edit_outlined,
                  color: PowerMeColors.teal,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        InfoCard(
          spacing: 0,
          children: [
            MenuRow(
              label: copy.text('Tín dụng sạc', 'Charging credit'),
              icon: Icons.account_balance_wallet_outlined,
              onTap: () => context.push('/credit'),
            ),
            const Divider(height: 1),
            MenuRow(
              label: copy.text('Lịch sử và hóa đơn', 'History and invoices'),
              icon: Icons.receipt_long_outlined,
              onTap: () => context.push('/history'),
            ),
            const Divider(height: 1),
            MenuRow(
              label: copy.text('Điểm PowerMe', 'PowerMe points'),
              icon: Icons.stars_outlined,
              onTap: () => context.push('/loyalty'),
            ),
            // const Divider(height: 1),
            // MenuRow(
            //   label: copy.text('Giữ chỗ của tôi', 'My reservations'),
            //   icon: Icons.bookmark_border_rounded,
            //   onTap: () => context.push('/reserve'),
            // ),
          ],
        ),
        const SizedBox(height: 12),
        Text(copy.vehicle, style: text.titleMedium),
        const SizedBox(height: 12),
        if (profile.vehicles.isEmpty)
          InfoCard(
            children: [
              Text(
                copy.text('Bạn chưa thêm xe nào.', 'You have no vehicles yet.'),
              ),
            ],
          ),
        for (final vehicle in profile.vehicles) ...[
          Card(
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: BorderSide(
                color: profile.vehicleId == vehicle.id
                    ? PowerMeColors.teal.withValues(alpha: .48)
                    : PowerMeColors.outline.withValues(alpha: .5),
              ),
            ),
            child: Padding(
              padding: const EdgeInsets.all(18),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: PowerMeColors.black,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color:
                            (profile.vehicleId == vehicle.id
                                    ? PowerMeColors.teal
                                    : PowerMeColors.gold)
                                .withValues(alpha: .35),
                      ),
                    ),
                    child: Icon(
                      Icons.directions_car_outlined,
                      size: 20,
                      color: profile.vehicleId == vehicle.id
                          ? PowerMeColors.teal
                          : PowerMeColors.gold,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(vehicle.label, style: text.titleMedium),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: [
                            for (final c in vehicle.connectors)
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 9,
                                  vertical: 4,
                                ),
                                decoration: BoxDecoration(
                                  color: PowerMeColors.black,
                                  borderRadius: BorderRadius.circular(8),
                                  border: Border.all(
                                    color: PowerMeColors.outline.withValues(
                                      alpha: .55,
                                    ),
                                  ),
                                ),
                                child: Text(
                                  c,
                                  style: text.labelMedium?.copyWith(
                                    color: PowerMeColors.muted,
                                  ),
                                ),
                              ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            OutlinedButton(
                              key: Key('select-${vehicle.id}'),
                              onPressed:
                                  state.busy || profile.vehicleId == vehicle.id
                                  ? null
                                  : () => ref
                                        .read(
                                          profileControllerProvider.notifier,
                                        )
                                        .selectVehicle(vehicle.id),
                              child: Text(
                                profile.vehicleId == vehicle.id
                                    ? copy.text('Đang dùng', 'Selected')
                                    : copy.text('Chọn xe', 'Select'),
                              ),
                            ),
                            IconButton(
                              key: Key('edit-${vehicle.id}'),
                              tooltip: copy.text('Sửa xe', 'Edit vehicle'),
                              onPressed: state.busy
                                  ? null
                                  : () => context.push(
                                      '/vehicles/${vehicle.id}/edit',
                                    ),
                              icon: const Icon(Icons.edit_outlined),
                            ),
                            IconButton(
                              key: Key('remove-${vehicle.id}'),
                              tooltip: copy.text('Xóa xe', 'Remove vehicle'),
                              onPressed: state.busy
                                  ? null
                                  : () async {
                                      final remove = await showDialog<bool>(
                                        context: context,
                                        builder: (dialogContext) => AlertDialog(
                                          title: Text(
                                            copy.text(
                                              'Xóa xe?',
                                              'Remove vehicle?',
                                            ),
                                          ),
                                          content: Text(vehicle.label),
                                          actions: [
                                            TextButton(
                                              onPressed: () => Navigator.pop(
                                                dialogContext,
                                                false,
                                              ),
                                              child: Text(
                                                copy.text(
                                                  'Giữ xe',
                                                  'Keep vehicle',
                                                ),
                                              ),
                                            ),
                                            TextButton(
                                              onPressed: () => Navigator.pop(
                                                dialogContext,
                                                true,
                                              ),
                                              child: Text(
                                                copy.text('Xóa', 'Remove'),
                                              ),
                                            ),
                                          ],
                                        ),
                                      );
                                      if (remove == true && context.mounted) {
                                        await ref
                                            .read(
                                              profileControllerProvider
                                                  .notifier,
                                            )
                                            .removeVehicle(vehicle.id);
                                      }
                                    },
                              icon: const Icon(Icons.delete_outline),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
        ],
        OutlinedButton.icon(
          key: const Key('add-vehicle'),
          onPressed: state.busy ? null : () => context.push('/vehicles/new'),
          icon: const Icon(Icons.add),
          label: Text(copy.text('Thêm xe', 'Add vehicle')),
        ),
        if (state.failure != null)
          FailureNotice(
            copy.text(
              'Chưa lưu được thay đổi. Vui lòng thử lại.',
              'Changes could not be saved. Please retry.',
            ),
          ),
        const SizedBox(height: 28),
        const _LanguageSelector(),
        const SizedBox(height: 20),
        _SignOutButton(copy: copy),
        const SizedBox(height: 8),
        TextButton(
          key: const Key('request-closure'),
          onPressed: paymentState.busy
              ? null
              : () async {
                  final accepted = await showDialog<bool>(
                    context: context,
                    builder: (ctx) => AlertDialog(
                      title: Text(
                        copy.text(
                          'Yêu cầu đóng tài khoản?',
                          'Request account closure?',
                        ),
                      ),
                      content: Text(
                        copy.text(
                          'Tài khoản chỉ được đóng sau khi kiểm tra phiên sạc, lần nạp và hoàn tín dụng còn lại về nguồn thanh toán. Điểm còn lại sẽ không được giữ khi tài khoản đóng.',
                          'Your account can only be closed after checking active sessions, top-ups, and refunding remaining credit to the payment source. Remaining points will not be kept once closed.',
                        ),
                      ),
                      actions: [
                        TextButton(
                          onPressed: () => Navigator.pop(ctx, false),
                          child: Text(
                            copy.text('Giữ tài khoản', 'Keep account'),
                          ),
                        ),
                        FilledButton(
                          onPressed: () => Navigator.pop(ctx, true),
                          child: Text(
                            copy.text('Gửi yêu cầu', 'Submit request'),
                          ),
                        ),
                      ],
                    ),
                  );
                  if (accepted == true && context.mounted) {
                    await ref
                        .read(paymentsControllerProvider.notifier)
                        .closeAccount();
                  }
                },
          child: Text(
            copy.text('Yêu cầu đóng tài khoản', 'Request account closure'),
          ),
        ),
      ],
    );
  }
}

class _LanguageSelector extends ConsumerWidget {
  const _LanguageSelector();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(profileControllerProvider);
    final profile = state.profile;
    final copy = AppCopy(profile.language);
    final text = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(copy.languageTitle, style: text.titleMedium),
        const SizedBox(height: 12),
        for (final language in AppLanguage.values) ...[
          Semantics(
            selected: profile.language == language,
            child: OutlinedButton(
              key: Key('language-${language.name}'),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(48, 56),
                padding: const EdgeInsets.all(16),
                foregroundColor: profile.language == language
                    ? PowerMeColors.teal
                    : PowerMeColors.text,
                side: BorderSide(
                  color: profile.language == language
                      ? PowerMeColors.teal
                      : PowerMeColors.outline,
                ),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
              onPressed: state.busy
                  ? null
                  : () => ref
                        .read(profileControllerProvider.notifier)
                        .selectLanguage(language),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      language == AppLanguage.vietnamese
                          ? 'Tiếng Việt'
                          : 'English',
                    ),
                  ),
                  const SizedBox(width: 8),
                  Icon(
                    profile.language == language
                        ? Icons.check_circle_outline_rounded
                        : Icons.circle_outlined,
                    size: 22,
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
        ],
      ],
    );
  }
}

class _AccountIdentity extends StatelessWidget {
  const _AccountIdentity({required this.profile});
  final DriverProfile profile;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final identity = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          profile.displayName,
          style: text.titleLarge?.copyWith(fontWeight: FontWeight.w700),
        ),
        if (profile.email.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(
            profile.email,
            style: text.bodyMedium?.copyWith(color: PowerMeColors.muted),
          ),
        ],
      ],
    );
    const avatar = CircleAvatar(
      radius: 28,
      backgroundColor: PowerMeColors.graphite,
      foregroundColor: PowerMeColors.gold,
      child: Icon(Icons.person_outline_rounded, size: 30),
    );
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        gradient: LinearGradient(
          begin: Alignment.bottomLeft,
          end: Alignment.topRight,
          colors: [
            Color.alphaBlend(
              PowerMeColors.teal.withValues(alpha: .07),
              PowerMeColors.graphite,
            ),
            Color.alphaBlend(
              PowerMeColors.gold.withValues(alpha: .10),
              PowerMeColors.graphite,
            ),
          ],
        ),
      ),
      child: MediaQuery.textScalerOf(context).scale(14) > 19
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [avatar, const SizedBox(height: 16), identity],
            )
          : Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                avatar,
                const SizedBox(width: 16),
                Expanded(child: identity),
              ],
            ),
    );
  }
}

class _AccountSummary extends StatelessWidget {
  const _AccountSummary({
    required this.icon,
    required this.label,
    required this.accent,
    required this.child,
    required this.onTap,
  });
  final IconData icon;
  final String label;
  final Color accent;
  final Widget child;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Material(
    color: PowerMeColors.graphite,
    borderRadius: BorderRadius.circular(12),
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(
                    label,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: PowerMeColors.muted,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Icon(icon, size: 20, color: accent),
              ],
            ),
            const SizedBox(height: 16),
            child,
          ],
        ),
      ),
    ),
  );
}

class _AccountGroup extends StatelessWidget {
  const _AccountGroup({required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Semantics(
        header: true,
        child: Text(
          title,
          style: Theme.of(context).textTheme.titleSmall?.copyWith(
            color: PowerMeColors.muted,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      const SizedBox(height: 12),
      Material(
        color: PowerMeColors.graphite,
        borderRadius: BorderRadius.circular(12),
        clipBehavior: Clip.antiAlias,
        child: Column(
          children: [
            for (final (index, child) in children.indexed) ...[
              if (index > 0)
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 16),
                  child: Divider(),
                ),
              child,
            ],
          ],
        ),
      ),
    ],
  );
}

class _AccountMenu extends StatelessWidget {
  const _AccountMenu({
    super.key,
    required this.label,
    required this.icon,
    required this.onTap,
    this.description,
    this.value,
    this.accent = PowerMeColors.muted,
  });
  final String label;
  final String? description;
  final String? value;
  final IconData icon;
  final Color accent;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final stacked =
        MediaQuery.sizeOf(context).width < 360 ||
        MediaQuery.textScalerOf(context).scale(14) > 19;
    final badge = value == null
        ? null
        : Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
            decoration: BoxDecoration(
              color: PowerMeColors.gold.withValues(alpha: .10),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              value!,
              style: text.labelMedium?.copyWith(color: PowerMeColors.gold),
            ),
          );
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: accent.withValues(alpha: .10),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, color: accent, size: 22),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: text.titleMedium?.copyWith(
                      color: onTap == null
                          ? PowerMeColors.muted
                          : PowerMeColors.text,
                    ),
                  ),
                  if (description != null) ...[
                    const SizedBox(height: 4),
                    Text(description!, style: text.bodySmall),
                  ],
                  if (stacked && badge != null) ...[
                    const SizedBox(height: 8),
                    badge,
                  ],
                ],
              ),
            ),
            if (!stacked && badge != null) ...[const SizedBox(width: 8), badge],
            const SizedBox(width: 8),
            const Icon(
              Icons.chevron_right_rounded,
              size: 18,
              color: PowerMeColors.muted,
            ),
          ],
        ),
      ),
    );
  }
}

class _SignOutButton extends ConsumerStatefulWidget {
  const _SignOutButton({required this.copy});
  final AppCopy copy;
  @override
  ConsumerState<_SignOutButton> createState() => _SignOutButtonState();
}

class _SignOutButtonState extends ConsumerState<_SignOutButton> {
  bool _confirming = false;
  @override
  Widget build(BuildContext context) {
    final copy = widget.copy;
    final auth = ref.watch(authControllerProvider);
    final label = copy.text('Đăng xuất', 'Sign out');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (auth.failure == AuthFailure.logoutAllFailed)
          FailureNotice(
            copy.text(
              'Chưa xác nhận đăng xuất mọi thiết bị. Vui lòng thử lại.',
              'Signing out all devices could not be confirmed. Please retry.',
            ),
          ),
        OutlinedButton.icon(
          key: const Key('logout'),
          style: OutlinedButton.styleFrom(
            foregroundColor: Theme.of(context).colorScheme.error,
            backgroundColor: Theme.of(
              context,
            ).colorScheme.error.withValues(alpha: .05),
            side: BorderSide(
              color: Theme.of(context).colorScheme.error.withValues(alpha: .5),
            ),
          ),
          onPressed: _confirming || auth.busy
              ? null
              : () async {
                  final scope = ref.read(authControllerProvider).scope;
                  if (scope == null) return;
                  setState(() => _confirming = true);
                  final all = await showModalBottomSheet<bool>(
                    context: context,
                    useSafeArea: true,
                    isScrollControlled: true,
                    showDragHandle: true,
                    builder: (sheetContext) => SingleChildScrollView(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          ListTile(
                            key: const Key('logout-device-option'),
                            minVerticalPadding: 12,
                            leading: const Icon(Icons.logout),
                            title: Text(
                              copy.text('Thiết bị này', 'This device'),
                            ),
                            onTap: () => Navigator.pop(sheetContext, false),
                          ),
                          ListTile(
                            key: const Key('logout-all-option'),
                            minVerticalPadding: 12,
                            leading: const Icon(Icons.devices),
                            title: Text(
                              copy.text('Mọi thiết bị', 'All devices'),
                            ),
                            onTap: () => Navigator.pop(sheetContext, true),
                          ),
                        ],
                      ),
                    ),
                  );
                  if (!mounted) return;
                  if (all == null ||
                      !identical(
                        scope,
                        ref.read(authControllerProvider).scope,
                      )) {
                    setState(() => _confirming = false);
                    return;
                  }
                  final confirmationLabel = all
                      ? copy.text(
                          'Đăng xuất mọi thiết bị',
                          'Sign out all devices',
                        )
                      : label;
                  final confirmed = await showDialog<bool>(
                    context: this.context,
                    builder: (dialogContext) => AlertDialog(
                      scrollable: true,
                      title: Text('$confirmationLabel?'),
                      content: Text(
                        all
                            ? copy.text(
                                'Bạn sẽ bị đăng xuất khỏi mọi thiết bị, kể cả máy này.',
                                'You will be signed out of all devices, including this one.',
                              )
                            : copy.text(
                                'Bạn có thể đăng nhập lại để tiếp tục.',
                                'You can sign in again to continue.',
                              ),
                      ),
                      actions: [
                        TextButton(
                          onPressed: () => Navigator.pop(dialogContext, false),
                          child: Text(copy.text('Ở lại', 'Stay')),
                        ),
                        TextButton(
                          key: Key(
                            all ? 'confirm-logout-all' : 'confirm-logout',
                          ),
                          onPressed: () => Navigator.pop(dialogContext, true),
                          child: Text(confirmationLabel),
                        ),
                      ],
                    ),
                  );
                  if (!mounted) return;
                  setState(() => _confirming = false);
                  if (confirmed == true &&
                      identical(
                        scope,
                        ref.read(authControllerProvider).scope,
                      )) {
                    await ref
                        .read(authControllerProvider.notifier)
                        .logout(scope, allDevices: all);
                  }
                },
          icon: const Icon(Icons.logout),
          label: Text(label),
        ),
      ],
    );
  }
}
