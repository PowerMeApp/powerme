import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/flow_page.dart';
import '../../../core/widgets/history_filter_page.dart';
import '../../auth/application/auth_controller.dart';
import '../../profile/application/profile_controller.dart';
import '../../stations/application/station_discovery_controller.dart';
import '../../stations/application/connector_lookup_controller.dart';
import '../../stations/presentation/discovery_origin_panel.dart';
import '../../stations/presentation/api_discovery_components.dart';
import '../application/reservation_controller.dart';
import '../domain/reservation.dart';

String reservationStatus(ReservationStatus status, AppCopy copy) =>
    switch (status) {
      ReservationStatus.active => copy.text('Đang giữ chỗ', 'Reserved'),
      ReservationStatus.fulfilled => copy.text(
        'Đã xác nhận tới trạm',
        'Arrival confirmed',
      ),
      ReservationStatus.cancelledFree => copy.text(
        'Đã hủy · miễn phí',
        'Cancelled · no fee',
      ),
      ReservationStatus.cancelledLate => copy.text(
        'Đã hủy muộn',
        'Cancelled late',
      ),
      ReservationStatus.expiredNoShow => copy.text(
        'Đã hết hạn · vắng mặt',
        'Expired · no-show',
      ),
      ReservationStatus.voided => copy.text(
        'Đã kết thúc · không thu phí',
        'Voided · no fee',
      ),
      ReservationStatus.unknown => copy.text(
        'Chưa rõ trạng thái',
        'Status unknown',
      ),
    };
bool _cancellationPending(Reservation booking, ReservationState state) =>
    booking.isActive &&
    (booking.cancellationPending ||
        (state.booking?.number == booking.number && state.cancelPending));

String reservationIssue(String code, AppCopy copy) => switch (code) {
  'eta_unavailable' || 'provider_unavailable' => copy.text(
    'Chưa lấy được thời gian đường đi tới trạm. Hãy thử tải lại điều khoản sau.',
    'Travel time to the station is unavailable. Try reloading the terms later.',
  ),
  'tariff_unavailable' => copy.text(
    'Trạm chưa có biểu giá khả dụng để xem điều khoản đặt chỗ. Hãy thử lại sau.',
    'The station tariff is unavailable for booking terms. Try again later.',
  ),
  'invalid_response' => copy.text(
    'Dữ liệu điều khoản đặt chỗ chưa hợp lệ. Chưa thể xác nhận; hãy thử lại sau.',
    'The booking terms response is invalid. Confirmation is unavailable; try again later.',
  ),
  'create_unknown' => copy.text(
    'Chưa xác định kết quả đặt chỗ. Đang tra cứu lượt đã gửi; không gửi lại yêu cầu.',
    'Booking outcome is unknown. Checking the submitted booking without sending it again.',
  ),
  'delivery_unknown' => copy.text(
    'Chưa xác nhận trụ đã nhận yêu cầu. Hãy kiểm tra trạng thái trước khi tới trạm.',
    'Charger delivery is unconfirmed. Check the status before travelling.',
  ),
  'cancel_pending' => copy.text(
    'Trụ chưa xác nhận hủy. Chỗ vẫn đang giữ; kết quả sẽ được cập nhật.',
    'The charger has not confirmed cancellation. Your place is still held; the result will update.',
  ),
  'cancel_rejected' => copy.text(
    'Trụ chưa chấp nhận hủy. Chỗ vẫn đang được giữ; bạn có thể kiểm tra hoặc yêu cầu hủy lại.',
    'The charger did not accept cancellation. The booking is still held; check it or request cancellation again.',
  ),
  'insufficient_credit' || 'credit_unavailable' => copy.text(
    'Tín dụng khả dụng chưa đủ để đặt chỗ. Hãy kiểm tra tín dụng.',
    'Available credit is insufficient for this booking. Check your credit.',
  ),
  'reservation_cooldown' => copy.text(
    'Bạn vừa hủy nhiều lượt tại trạm này. Hãy thử lại sau thời gian chờ.',
    'Too many recent cancellations at this station. Try again after the cooldown.',
  ),
  'reservation_too_far' => copy.text(
    'Thời gian tới trạm vượt giới hạn đặt chỗ.',
    'Travel time exceeds the booking window.',
  ),
  'connector_unavailable' ||
  'reservation_rejected' ||
  'reservation_conflict' => copy.text(
    'Súng sạc hiện chưa thể đặt. Hãy chọn lại từ trạm.',
    'This connector cannot be booked now. Select again from the station.',
  ),
  'location_consent_required' || 'scope_changed' => copy.text(
    'Điểm đi hoặc xe đã đổi. Hãy chọn lại để xem điều khoản mới.',
    'The origin or vehicle changed. Select again to review new terms.',
  ),
  _ => copy.text(
    'Chưa tải được trạng thái. Kiểm tra kết nối rồi thử tra cứu lại.',
    'Status is unavailable. Check your connection and try reading it again.',
  ),
};

class ReservationVisibility extends ConsumerStatefulWidget {
  const ReservationVisibility({super.key, required this.child});
  final Widget child;
  @override
  ConsumerState<ReservationVisibility> createState() =>
      _ReservationVisibilityState();
}

class _ReservationVisibilityState extends ConsumerState<ReservationVisibility>
    with WidgetsBindingObserver {
  late ReservationController _controller;
  bool _foreground = true, _current = false;
  @override
  void initState() {
    super.initState();
    _controller = ref.read(reservationControllerProvider.notifier);
    WidgetsBinding.instance.addObserver(this);
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    _foreground = lifecycle == null || lifecycle == AppLifecycleState.resumed;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final current = ModalRoute.isCurrentOf(context) ?? true;
    if (current != _current) {
      _current = current;
      _sync();
    }
  }

  void _sync() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (mounted) _controller.visible(this, _current && _foreground);
  });
  @override
  void didChangeAppLifecycleState(AppLifecycleState value) {
    _foreground = value == AppLifecycleState.resumed;
    _controller.foreground(_foreground);
    _sync();
  }

  @override
  void dispose() {
    _controller.visible(this, false);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

class ReservationConfirmScreen extends ConsumerStatefulWidget {
  const ReservationConfirmScreen({super.key, required this.target});
  final ReservationTarget target;
  @override
  ConsumerState<ReservationConfirmScreen> createState() =>
      _ReservationConfirmState();
}

class _ReservationConfirmState extends ConsumerState<ReservationConfirmScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        ref.read(reservationControllerProvider.notifier).prepare(widget.target);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final copy = ref.watch(discoveryCopyProvider);
    final state = ref.watch(reservationControllerProvider);
    final controller = ref.read(reservationControllerProvider.notifier);
    final preview = identical(state.target, widget.target)
        ? state.preview
        : null;
    return ReservationVisibility(
      child: _BookingPage(
        title: copy.text('Xác nhận đặt chỗ', 'Confirm booking'),
        backLocation: '/discover',
        backTooltip: copy.back,
        children: [
          Text(
            widget.target.label.split(' · ').first,
            style: Theme.of(context).textTheme.titleLarge,
          ),
          if (widget.target.label.contains(' · '))
            Text(
              widget.target.label.split(' · ').skip(1).join(' · '),
              style: Theme.of(context).textTheme.bodyLarge,
            ),
          const SizedBox(height: 16),
          if (state.loading) const LinearProgressIndicator(),
          if (state.issue != null)
            _Notice(reservationIssue(state.issue!, copy)),
          if (state.uncertain)
            OutlinedButton(
              onPressed: controller.reconcile,
              child: Text(
                copy.text('Tra cứu lượt đã gửi', 'Check submitted booking'),
              ),
            ),
          if (state.booking?.isActive == true)
            FilledButton(
              onPressed: () =>
                  context.push('/bookings/${state.booking!.number}'),
              child: Text(
                copy.text('Xem lượt đang giữ', 'View active booking'),
              ),
            ),
          if (preview != null) ...[
            InfoCard(
              children: [
                ValueLine(
                  copy.text('Thời gian đến trạm', 'Travel time'),
                  estimatedMinutes(preview.etaSeconds / 60, copy),
                ),
                ValueLine(
                  copy.text('Thời gian giữ', 'Hold window'),
                  copy.text(
                    '${preview.holdMinutes} phút',
                    '${preview.holdMinutes} min',
                  ),
                ),
                Text(
                  copy.text(
                    'Chỗ được giữ sau khi trụ xác nhận.',
                    'Your place is held after the charger confirms.',
                  ),
                ),
              ],
            ),
            InfoCard(
              children: [
                ValueLine(
                  copy.text('Tín dụng giữ', 'Credit hold'),
                  vnd(preview.heldVnd, copy: copy),
                ),
                ValueLine(
                  copy.text('Hủy muộn', 'Late cancellation'),
                  vnd(preview.lateCancelFeeVnd, copy: copy),
                ),
                ValueLine(
                  copy.text('Vắng mặt có xác nhận', 'Confirmed no-show'),
                  vnd(preview.noShowFeeVnd, copy: copy),
                ),
                Text(
                  copy.text(
                    'Miễn phí trong ${preview.freeCancelGraceSeconds} giây đầu.',
                    'Free in the first ${preview.freeCancelGraceSeconds} seconds.',
                  ),
                ),
                Text(
                  copy.text(
                    'Sau ${preview.freeCancelGraceSeconds} giây: nếu hủy trong ${preview.lateCancelWindowSeconds ~/ 60} phút cuối trước khi hết hạn, áp dụng phí hủy muộn.',
                    'After ${preview.freeCancelGraceSeconds} seconds: cancellation in the final ${preview.lateCancelWindowSeconds ~/ 60} minutes before expiry incurs the late fee.',
                  ),
                ),
                Text(
                  copy.text(
                    'Cần ${vnd(preview.heldVnd, copy: copy)} tín dụng khả dụng.',
                    '${vnd(preview.heldVnd, copy: copy)} of available credit is required.',
                  ),
                ),
              ],
            ),
            if (!preview.eligible)
              _Notice(
                copy.text(
                  'Thời gian giữ vượt giới hạn 15 phút. Chọn một trạm gần hơn.',
                  'The hold exceeds the 15-minute limit. Choose a closer station.',
                ),
              ),
          ],
          if (preview == null &&
              !state.loading &&
              !state.busy &&
              !state.uncertain &&
              state.booking?.isActive != true)
            OutlinedButton(
              onPressed: () => controller.prepare(widget.target),
              child: Text(copy.text('Tải lại điều khoản', 'Reload terms')),
            ),
          FilledButton(
            key: const Key('reservation-confirm'),
            onPressed: preview != null && state.canCreate
                ? () async {
                    final number = await controller.create();
                    if (context.mounted && number != null) {
                      context.replace('/bookings/$number');
                    }
                  }
                : null,
            child: Text(
              state.busy
                  ? copy.text('Đang gửi…', 'Submitting…')
                  : copy.text('Xác nhận giữ chỗ', 'Confirm reservation'),
            ),
          ),
        ],
      ),
    );
  }
}

class ActiveReservationBanner extends ConsumerWidget {
  const ActiveReservationBanner({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(reservationControllerProvider);
    final booking = state.booking;
    final copy = ref.watch(discoveryCopyProvider);
    if (booking?.isActive != true && !state.uncertain) {
      return const SizedBox.shrink();
    }
    return Card(
      child: ListTile(
        key: const Key('active-reservation-banner'),
        leading: const Icon(
          Icons.event_available_outlined,
          color: PowerMeColors.gold,
        ),
        title: Text(
          booking == null
              ? copy.text('Đang tra cứu lượt đặt', 'Checking booking')
              : copy.text(
                  'Đang giữ chỗ #${booking.number}',
                  'Reserved #${booking.number}',
                ),
        ),
        subtitle: Text(
          booking?.isActive == true &&
                  (state.cancelPending || booking!.cancellationPending)
              ? copy.text('Đang chờ xác nhận hủy', 'Awaiting cancellation')
              : booking == null
              ? copy.text('Chưa xác định kết quả', 'Outcome unknown')
              : ict(booking.expiresAt),
        ),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => context.push(
          booking == null ? '/bookings' : '/bookings/${booking.number}',
        ),
      ),
    );
  }
}

class ReservationsScreen extends ConsumerStatefulWidget {
  const ReservationsScreen({super.key});
  @override
  ConsumerState<ReservationsScreen> createState() => _ReservationsState();
}

class _ReservationsState extends ConsumerState<ReservationsScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) ref.read(reservationListProvider.notifier).load();
    });
  }

  bool _filterOpen = false;
  Object? _filterOwner;
  String? _status, _vehicle, _site, _from, _to;
  bool _invalidDates = false;

  void _filter() {
    final current = ref.read(reservationListProvider).filter;
    setState(() {
      _filterOwner = ref.read(authScopeProvider);
      _status = current.status;
      _vehicle = current.vehicleId;
      _site = current.siteId;
      _from = current.dateFrom;
      _to = current.dateTo;
      _invalidDates = false;
      _filterOpen = true;
    });
  }

  Future<void> _date(bool first) async {
    final owner = _filterOwner;
    final now = DateTime.now();
    final value = await showDatePicker(
      context: context,
      initialDate: DateTime.tryParse((first ? _from : _to) ?? '') ?? now,
      firstDate: DateTime(2020),
      lastDate: DateTime(now.year + 1),
    );
    if (value == null ||
        !mounted ||
        !_filterOpen ||
        !identical(owner, ref.read(authScopeProvider))) {
      return;
    }
    setState(() {
      final date = value.toIso8601String().substring(0, 10);
      if (first) {
        _from = date;
      } else {
        _to = date;
      }
      _invalidDates = false;
    });
  }

  Widget _filterPage(AppCopy copy) {
    final owner = _filterOwner;
    final selected = ref.watch(selectedDiscoveryStationProvider);
    final active = ref.watch(reservationControllerProvider).booking;
    final rows = ref.watch(reservationListProvider).rows.items;
    final sites = <String, String>{
      for (final row in rows)
        if (row.siteId != null) row.siteId!: row.siteName ?? row.siteId!,
      if (selected != null) selected.id: selected.name,
      if (active?.siteId != null)
        active!.siteId!: active.siteName ?? active.siteId!,
    };
    final vehicles = <String, String>{
      for (final v in ref.watch(profileControllerProvider).profile.vehicles)
        v.id: v.label,
    };
    Widget choice(
      String name,
      String label,
      String? value,
      Map<String, String> options,
      ValueChanged<String?> changed, {
      String? helper,
    }) => DropdownButtonFormField<String>(
      key: ValueKey(('reservation-filter', name, value)),
      initialValue: value ?? '',
      isExpanded: true,
      isDense: false,
      itemHeight: null,
      decoration: InputDecoration(
        labelText: label,
        helperText: helper,
        helperMaxLines: 5,
      ),
      items: [
        DropdownMenuItem(value: '', child: Text(copy.text('Tất cả', 'All'))),
        for (final entry in {
          ...options,
          if (value != null && !options.containsKey(value)) value: value,
        }.entries)
          DropdownMenuItem(value: entry.key, child: Text(entry.value)),
      ],
      onChanged: (value) => setState(() => changed(value == '' ? null : value)),
    );
    return HistoryFilterPage(
      copy: copy,
      onBack: () => setState(() => _filterOpen = false),
      onReset: () => setState(() {
        _status = _vehicle = _site = _from = _to = null;
        _invalidDates = false;
      }),
      onApply: () {
        if (!mounted || !identical(owner, ref.read(authScopeProvider))) return;
        if (_from != null && _to != null && _from!.compareTo(_to!) > 0) {
          setState(() => _invalidDates = true);
          return;
        }
        final filter = ReservationFilter(
          status: _status,
          vehicleId: _vehicle,
          siteId: _site,
          dateFrom: _from,
          dateTo: _to,
        );
        setState(() => _filterOpen = false);
        ref.read(reservationListProvider.notifier).load(filter: filter);
      },
      children: [
        choice('status', copy.text('Trạng thái', 'Status'), _status, {
          for (final status in [
            'active',
            'fulfilled',
            'cancelled_free',
            'cancelled_late',
            'expired_no_show',
            'voided',
          ])
            status: reservationStatus(ReservationStatus.fromWire(status), copy),
        }, (v) => _status = v),
        const SizedBox(height: 16),
        choice(
          'vehicle',
          copy.text('Xe', 'Vehicle'),
          _vehicle,
          vehicles,
          (v) => _vehicle = v,
        ),
        const SizedBox(height: 16),
        choice(
          'site',
          copy.text('Trạm', 'Station'),
          _site,
          sites,
          (v) => _site = v,
          helper: copy.text(
            'Các trạm từ lượt đặt đã tải và trạm đang chọn.',
            'Sites from loaded bookings and the selected station.',
          ),
        ),
        const SizedBox(height: 16),
        OutlinedButton(
          key: const Key('reservation-filter-from'),
          onPressed: () => _date(true),
          child: Text(
            copy.text('Từ ngày: ${_from ?? '—'}', 'From: ${_from ?? '—'}'),
          ),
        ),
        const SizedBox(height: 12),
        OutlinedButton(
          key: const Key('reservation-filter-to'),
          onPressed: () => _date(false),
          child: Text(
            copy.text('Đến ngày: ${_to ?? '—'}', 'To: ${_to ?? '—'}'),
          ),
        ),
        if (_invalidDates)
          Semantics(
            liveRegion: true,
            child: Text(
              copy.text(
                'Ngày kết thúc phải từ ngày bắt đầu trở đi.',
                'End date must be on or after start date.',
              ),
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final copy = ref.watch(discoveryCopyProvider);
    ref.listen(authScopeProvider, (previous, next) {
      if (!identical(previous, next) && _filterOpen) {
        setState(() {
          _filterOpen = false;
          _filterOwner = null;
          _status = _vehicle = _site = _from = _to = null;
        });
      }
    });
    if (_filterOpen) return _filterPage(copy);
    final state = ref.watch(reservationListProvider);
    final active = ref.watch(reservationControllerProvider);
    final controller = ref.read(reservationListProvider.notifier);
    return ReservationVisibility(
      child: _BookingPage(
        title: copy.text('Lượt đặt của tôi', 'My bookings'),
        backLocation: '/profile',
        backTooltip: copy.back,
        children: [
          const ActiveReservationBanner(),
          Wrap(
            spacing: 8,
            children: [
              IconButton(
                key: const Key('reservation-filters'),
                tooltip: copy.text('Bộ lọc', 'Filters'),
                onPressed: _filter,
                icon: const Icon(Icons.tune),
              ),
              OutlinedButton(
                onPressed: state.loading ? null : () => controller.load(),
                child: Text(copy.text('Làm mới', 'Refresh')),
              ),
            ],
          ),
          if (state.loading) const LinearProgressIndicator(),
          if (state.issue != null)
            _Notice(reservationIssue(state.issue!, copy)),
          if (state.loaded && state.rows.items.isEmpty)
            Text(
              copy.text('Không có lượt đặt phù hợp.', 'No matching bookings.'),
            ),
          for (final row in state.rows.items)
            Card(
              child: ListTile(
                key: ValueKey('booking-${row.number}'),
                title: Text(
                  '#${row.number} · ${reservationStatus(row.status, copy)}',
                ),
                subtitle: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (row.siteName != null) Text(row.siteName!),
                    if (_cancellationPending(row, active))
                      Text(
                        copy.text(
                          'Đang chờ xác nhận hủy',
                          'Awaiting cancellation',
                        ),
                      ),
                    Text(
                      '${row.displayCode ?? '—'} / ${row.connectorNo ?? '—'}',
                    ),
                    Text(ict(row.expiresAt)),
                    Text(
                      '${copy.text('Phí đã ghi nhận', 'Recorded fee')}: ${vnd(row.feeVnd, copy: copy)}',
                    ),
                  ],
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => context.push('/bookings/${row.number}'),
              ),
            ),
          if (state.rows.hasNext)
            OutlinedButton(
              key: const Key('reservation-load-more'),
              onPressed: state.loading
                  ? null
                  : () => controller.load(more: true),
              child: Text(copy.text('Tải thêm', 'Load more')),
            ),
          if (state.issue != null)
            OutlinedButton(
              onPressed: state.loading
                  ? null
                  : () => controller.load(
                      more: state.rows.items.isNotEmpty && state.rows.hasNext,
                    ),
              child: Text(copy.text('Thử lại', 'Retry')),
            ),
        ],
      ),
    );
  }
}

class ReservationDetailScreen extends ConsumerWidget {
  const ReservationDetailScreen({super.key, required this.number});
  final String number;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final copy = ref.watch(discoveryCopyProvider);
    final owner = ref.watch(authScopeProvider);
    final state = ref.watch(reservationControllerProvider);
    final detail = ref.watch(reservationDetailProvider(number));
    final controller = ref.read(reservationControllerProvider.notifier);
    return ReservationVisibility(
      child: _BookingPage(
        title: copy.text('Lượt đặt #$number', 'Booking #$number'),
        backLocation: '/bookings',
        backTooltip: copy.back,
        children: detail.when(
          loading: () => [const LinearProgressIndicator()],
          error: (_, _) => [
            _Notice(
              copy.text('Chưa tải được lượt đặt.', 'Booking unavailable.'),
            ),
            OutlinedButton(
              onPressed: () =>
                  ref.invalidate(reservationDetailProvider(number)),
              child: Text(copy.text('Thử lại', 'Retry')),
            ),
          ],
          data: (raw) {
            final b = controller.withMemoryPin(raw);
            final pending = _cancellationPending(b, state);
            return [
              Text(
                b.siteName ?? b.displayCode ?? '#$number',
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              if (b.address != null) Text(b.address!),
              const SizedBox(height: 16),
              StatusBadge(
                reservationStatus(b.status, copy),
                color: PowerMeColors.gold,
              ),
              const SizedBox(height: 16),
              if (state.booking?.number == number && state.issue != null)
                _Notice(reservationIssue(state.issue!, copy)),
              InfoCard(
                children: [
                  ValueLine(
                    copy.text('Súng đã đặt', 'Booked connector'),
                    '${b.displayCode ?? '—'} / ${b.connectorNo ?? '—'}',
                  ),
                  ValueLine(
                    copy.text('Xe đã đặt', 'Booked vehicle'),
                    b.vehicleLabel ?? copy.text('Xe đã đặt', 'Booked vehicle'),
                  ),
                  ValueLine(copy.text('Hết hạn', 'Expires'), ict(b.expiresAt)),
                  ValueLine(
                    copy.text('Tín dụng đang giữ', 'Current credit hold'),
                    vnd(b.heldVnd, copy: copy),
                  ),
                  ValueLine(
                    copy.text('Phí đã ghi nhận', 'Recorded fee'),
                    vnd(b.feeVnd, copy: copy),
                  ),
                ],
              ),
              if (b.isActive) ...[
                InfoCard(
                  children: [
                    Text(
                      copy.text('Mã đến trạm', 'Arrival PIN'),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    if (pending)
                      _Notice(
                        copy.text(
                          'Đang chờ xác nhận hủy · chỗ chưa được xác nhận hủy.',
                          'Awaiting cancellation · this booking is not confirmed cancelled.',
                        ),
                      ),
                    if (b.pin != null)
                      SelectableText(
                        b.pin!,
                        key: const Key('reservation-pin'),
                        style: Theme.of(context).textTheme.headlineLarge
                            ?.copyWith(
                              color: PowerMeColors.teal,
                              letterSpacing: 5,
                            ),
                      )
                    else
                      Text(
                        copy.text(
                          'Không còn mã trên thiết bị này. Mã chỉ được gửi một lần khi đặt; không thể cấp lại. Nếu không có mã, bạn có thể yêu cầu hủy.',
                          'The code is not available on this device. It was shown once when booking and cannot be reissued. You can request cancellation if you no longer have it.',
                        ),
                      ),
                    Text(
                      copy.text(
                        'Tại màn hình trụ, chọn đúng súng và nhập mã trước khi hết hạn. Sau khi trụ xác nhận đã tới, quét QR để bắt đầu sạc.',
                        'At the charger screen, select the booked connector and enter the PIN before expiry. After arrival is confirmed, scan QR to start charging.',
                      ),
                    ),
                    ReservationCountdown(
                      expiresAt: b.expiresAt,
                      onExpired: () {
                        controller.reconcile();
                        ref.invalidate(reservationDetailProvider(number));
                      },
                    ),
                  ],
                ),
              ],
              if (b.status == ReservationStatus.fulfilled &&
                  b.sessions.items.isEmpty)
                ReservationQrButton(booking: b),
              if (b.siteId != null)
                OutlinedButton.icon(
                  key: const Key('reservation-directions'),
                  onPressed: () => context.go('/discover'),
                  icon: const Icon(Icons.map_outlined),
                  label: Text(
                    copy.text(
                      'Mở Khám phá để dẫn đường',
                      'Open Discover for directions',
                    ),
                  ),
                ),
              OutlinedButton(
                onPressed: () {
                  controller.reconcile();
                  ref.invalidate(reservationDetailProvider(number));
                },
                child: Text(copy.text('Kiểm tra trạng thái', 'Check status')),
              ),
              if (b.isActive) ...[
                if (pending)
                  _Notice(
                    copy.text(
                      'Đã gửi yêu cầu hủy · đang chờ máy chủ xác nhận. Chỗ chưa được xác nhận hủy.',
                      'Cancellation requested · awaiting server confirmation. This booking is not confirmed cancelled.',
                    ),
                  ),
                OutlinedButton(
                  key: const Key('reservation-cancel'),
                  onPressed: state.busy || pending
                      ? null
                      : () => _cancel(context, ref, b, copy),
                  child: Text(copy.text('Hủy đặt chỗ', 'Cancel booking')),
                ),
              ],
              if (!b.historyComplete)
                Text(
                  copy.text(
                    'Lịch sử cũ có thể chưa đầy đủ.',
                    'Older history may be incomplete.',
                  ),
                ),
              ReservationAdditionalDetails(
                key: ValueKey((owner, number)),
                number: number,
              ),
            ];
          },
        ),
      ),
    );
  }

  Future<void> _cancel(
    BuildContext context,
    WidgetRef ref,
    Reservation b,
    AppCopy copy,
  ) async {
    final controller = ref.read(reservationControllerProvider.notifier);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        scrollable: true,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(copy.text('Yêu cầu hủy đặt chỗ?', 'Request cancellation?')),
            const SizedBox(height: 8),
            Text(
              copy.text('Cuộn để đọc đầy đủ', 'Scroll to read more'),
              style: Theme.of(context).textTheme.bodyMedium,
            ),
          ],
        ),
        content: Text(
          copy.text(
            'Mức phí cụ thể không có trong chi tiết lượt đặt này. Phí hủy tuân theo điều khoản đã xem khi đặt chỗ. Chỉ trạng thái máy chủ xác nhận mới quyết định phí và giải tỏa khoản giữ. Trong lúc chờ trụ, bạn có thể đóng màn hình và quay lại.',
            'Exact fees are not available in this booking detail. Cancellation fees follow the terms reviewed when booking. Only the confirmed server state determines fees and releases the hold. You may close this screen and return while waiting for the charger.',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(copy.text('Đóng', 'Close')),
          ),
          FilledButton(
            key: const Key('reservation-cancel-confirm'),
            onPressed: () => Navigator.pop(context, true),
            child: Text(copy.text('Gửi yêu cầu hủy', 'Request cancellation')),
          ),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) return;
    // Reconcile this owned active booking without adopting a historical detail.
    await controller.reconcile();
    if (context.mounted) await controller.cancel(b.number);
    ref.invalidate(reservationDetailProvider(b.number));
  }
}

class ReservationCountdown extends StatefulWidget {
  const ReservationCountdown({
    super.key,
    required this.expiresAt,
    required this.onExpired,
  });
  final DateTime expiresAt;
  final VoidCallback onExpired;
  @override
  State<ReservationCountdown> createState() => _ReservationCountdownState();
}

class _ReservationCountdownState extends State<ReservationCountdown>
    with WidgetsBindingObserver {
  Timer? _timer;
  bool _expired = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _start();
  }

  void _start() {
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted || ModalRoute.isCurrentOf(context) == false) return;
      setState(() {});
      if (!_expired && !widget.expiresAt.isAfter(DateTime.now())) {
        _expired = true;
        widget.onExpired();
        _timer?.cancel();
      }
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _start();
    } else {
      _timer?.cancel();
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final seconds = widget.expiresAt.difference(DateTime.now()).inSeconds;
    final copy = ProviderScope.containerOf(context).read(discoveryCopyProvider);
    return Text(
      seconds <= 0
          ? copy.text(
              'Đã tới giờ hết hạn · đang kiểm tra máy chủ',
              'Expiry time reached · checking server',
            )
          : copy.text(
              'Mã hết hạn sau ${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}',
              'PIN expires in ${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}',
            ),
    );
  }
}

class ReservationAdditionalDetails extends StatefulWidget {
  const ReservationAdditionalDetails({super.key, required this.number});
  final String number;
  @override
  State<ReservationAdditionalDetails> createState() =>
      _AdditionalDetailsState();
}

class _AdditionalDetailsState extends State<ReservationAdditionalDetails> {
  bool _expanded = false;
  @override
  Widget build(BuildContext context) {
    final copy = ProviderScope.containerOf(context).read(discoveryCopyProvider);
    return Card(
      child: ExpansionTile(
        key: const Key('reservation-additional-details'),
        title: Text(copy.text('Chi tiết bổ sung', 'Additional details')),
        minTileHeight: 48,
        childrenPadding: const EdgeInsets.all(16),
        onExpansionChanged: (value) => setState(() => _expanded = value),
        children: [
          if (_expanded)
            for (final kind in ReservationCollection.values)
              ReservationCollectionSection(
                key: ValueKey((widget.number, kind)),
                number: widget.number,
                kind: kind,
              ),
        ],
      ),
    );
  }
}

class ReservationCollectionSection extends ConsumerStatefulWidget {
  const ReservationCollectionSection({
    super.key,
    required this.number,
    required this.kind,
  });
  final String number;
  final ReservationCollection kind;
  @override
  ConsumerState<ReservationCollectionSection> createState() =>
      _CollectionState();
}

class _CollectionState extends ConsumerState<ReservationCollectionSection> {
  int _page = 1;
  @override
  Widget build(BuildContext context) {
    final copy = ref.watch(discoveryCopyProvider);
    final title = switch (widget.kind) {
      ReservationCollection.events => copy.text(
        'Lịch sử trạng thái',
        'Status timeline',
      ),
      ReservationCollection.transactions => copy.text(
        'Chi tiết phí',
        'Fee transactions',
      ),
      ReservationCollection.sessions => copy.text(
        'Phiên sạc liên kết',
        'Linked sessions',
      ),
      ReservationCollection.connectors => copy.text(
        'Đầu nối cùng trụ',
        'Connectors on this charger',
      ),
    };
    ReservationChildQuery query(int page) => (
      number: widget.number,
      kind: widget.kind,
      page: page,
      type: null,
      status: null,
      dateFrom: null,
      dateTo: null,
    );
    // Keep completed pages subscribed so append loading/retry retains earlier rows.
    final pages = [
      for (var page = 1; page <= _page; page++)
        ref.watch(reservationChildrenProvider(query(page))),
    ];
    final result = pages.last;
    final requestedPage = _page;
    final rows = <String, ReservationRow>{
      for (final page in pages)
        for (final row in page.asData?.value.items ?? <ReservationRow>[])
          row.id: row,
    };
    return Padding(
      key: ValueKey(('booking-section', widget.kind)),
      padding: const EdgeInsets.only(bottom: 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(title, style: Theme.of(context).textTheme.titleMedium),
          for (final row in rows.values)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    '#${row.id} · ${_typeLabel(row.event ?? row.type ?? '', copy)}',
                  ),
                  if (row.status != null)
                    Text(_relatedStatus(widget.kind, row.status!, copy)),
                  if (row.at != null) Text(ict(row.at!)),
                  if (row.amountVnd != null)
                    Text(vnd(row.amountVnd, copy: copy, signed: true)),
                  if (row.number != null)
                    Text(
                      copy.text(
                        'Súng ${row.number}',
                        'Connector ${row.number}',
                      ),
                    ),
                  if (row.statement != null)
                    Text(
                      copy.text(
                        'Bảng kê phiên ${row.statement!.sessionId}: ${vnd(row.statement!.amountVnd, copy: copy)}',
                        'Statement ${row.statement!.sessionId}: ${vnd(row.statement!.amountVnd, copy: copy)}',
                      ),
                    ),
                  if (widget.kind == ReservationCollection.sessions)
                    TextButton(
                      onPressed: () => context.push('/history'),
                      child: Text(
                        copy.text(
                          'Mở lịch sử phiên sạc',
                          'Open charging history',
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ...result.when(
            skipLoadingOnRefresh: false,
            loading: () => [const LinearProgressIndicator()],
            error: (_, _) => [
              Text(
                copy.text(
                  'Chưa tải được dữ liệu liên kết.',
                  'Related data is unavailable.',
                ),
              ),
              TextButton(
                onPressed: () => ref.invalidate(
                  reservationChildrenProvider(query(requestedPage)),
                ),
                child: Text(copy.text('Thử lại', 'Retry')),
              ),
            ],
            data: (p) => [
              if (rows.isEmpty)
                Text(copy.text('Chưa có bản ghi.', 'No records.')),
              if (p.hasNext)
                TextButton(
                  onPressed: () {
                    if (_page != requestedPage) return;
                    setState(() => _page++);
                  },
                  child: Text(copy.text('Tải thêm', 'Load more')),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

String _typeLabel(String type, AppCopy c) => switch (type) {
  'created' => c.text('Đã tạo', 'Created'),
  'status_changed' => c.text('Đổi trạng thái', 'Status changed'),
  'cancellation_requested' => c.text('Yêu cầu hủy', 'Cancellation requested'),
  'reservation_fee' => c.text('Phí đặt chỗ', 'Booking fee'),
  'idle_fee' => c.text('Phí chiếm chỗ', 'Idle fee'),
  'subscription_fee' => c.text('Phí gói thành viên', 'Membership fee'),
  'app_qr' => c.text('Ứng dụng', 'App'),
  'rfid' => 'RFID',
  'hmi_password' => c.text('Mã tại trụ', 'Charger PIN'),
  'free_vend' => c.text('Sạc tại trụ', 'Charger session'),
  'ccs2' => 'CCS2',
  'gbt' => 'GB/T',
  'type2' => 'Type 2',
  'chademo' => 'CHAdeMO',
  _ => c.text('Bản ghi', 'Record'),
};

String _relatedStatus(ReservationCollection kind, String status, AppCopy c) {
  if (kind == ReservationCollection.events) {
    return reservationStatus(ReservationStatus.fromWire(status), c);
  }
  return switch (status) {
    'active' || 'Charging' => c.text('Đang sạc', 'Charging'),
    'Available' => c.text('Trống', 'Available'),
    'pending' || 'Preparing' => c.text('Đang chuẩn bị', 'Preparing'),
    'paused' ||
    'SuspendedEV' ||
    'SuspendedEVSE' => c.text('Tạm dừng', 'Paused'),
    'stopping' || 'Finishing' => c.text('Đang kết thúc', 'Finishing'),
    'closed' => c.text('Đã dừng', 'Stopped'),
    'reconciled' => c.text('Đã đối soát', 'Reconciled'),
    'review' || 'orphaned' => c.text('Đang kiểm tra', 'Under review'),
    'Reserved' => c.text('Đang giữ chỗ', 'Reserved'),
    'failed' || 'Faulted' => c.text('Có lỗi', 'Fault'),
    'Unavailable' => c.text('Không khả dụng', 'Unavailable'),
    _ => c.text('Chưa rõ trạng thái', 'Status unknown'),
  };
}

class _Notice extends StatelessWidget {
  const _Notice(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 12),
    child: Semantics(liveRegion: true, child: Text(text)),
  );
}

class ReservationQrButton extends ConsumerWidget {
  const ReservationQrButton({super.key, required this.booking});
  final Reservation booking;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final copy = ref.watch(discoveryCopyProvider);
    final selected = ref.watch(discoveryVehicleProvider);
    final sameVehicle = selected == booking.vehicleId;
    return FilledButton.icon(
      key: const Key('reservation-open-qr'),
      icon: const Icon(Icons.qr_code_scanner),
      onPressed: booking.connectorId == null || booking.vehicleId == null
          ? null
          : () async {
              if (!sameVehicle) {
                await showDialog<void>(
                  context: context,
                  builder: (context) => AlertDialog(
                    scrollable: true,
                    title: Text(
                      copy.text(
                        'Dùng đúng xe đã đặt',
                        'Use the booked vehicle',
                      ),
                    ),
                    content: Text(
                      copy.text(
                        'Hãy chọn lại xe đã đặt trong Tài khoản trước khi quét QR. Không đổi súng đã đặt.',
                        'Select the original booked vehicle in Account before scanning QR. Keep the booked connector.',
                      ),
                    ),
                    actions: [
                      TextButton(
                        onPressed: () => Navigator.pop(context),
                        child: Text(copy.text('Đóng', 'Close')),
                      ),
                    ],
                  ),
                );
                return;
              }
              ref.read(reservationQrGuardProvider.notifier).select(booking);
              ref.read(connectorLookupProvider.notifier).clear();
              context.go('/scan', extra: booking);
            },
      label: Text(
        copy.text(
          'Quét QR đúng xe và súng đã đặt',
          'Scan QR for booked vehicle and connector',
        ),
      ),
    );
  }
}

class BookConnectorButton extends ConsumerWidget {
  const BookConnectorButton({
    super.key,
    required this.stationId,
    required this.connectorId,
    required this.label,
  });
  final String stationId, connectorId, label;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final copy = ref.watch(discoveryCopyProvider);
    final origin = ref.watch(discoveryContextProvider).origin;
    return FilledButton.tonalIcon(
      key: ValueKey(('book-connector', connectorId)),
      icon: const Icon(Icons.event_available_outlined),
      onPressed: () async {
        if (origin == null) {
          await showDiscoveryOriginPicker(context);
          return;
        }
        final session = ref.read(discoverySessionProvider);
        final selected = ref.read(selectedDiscoveryStationProvider);
        if (selected?.id != stationId ||
            selected?.connectors.any(
                  (c) => c.id == connectorId && c.availableNow == true,
                ) !=
                true) {
          return;
        }
        final target = ReservationTarget(
          scope: session.scope,
          vehicleId: session.vehicleId,
          connectorId: connectorId,
          siteId: stationId,
          origin: origin,
          locationConsent: true,
          label: label,
        );
        if (context.mounted) context.push('/bookings/confirm', extra: target);
      },
      label: Text(
        origin == null
            ? copy.text('Chọn điểm đi để đặt chỗ', 'Choose origin to book')
            : copy.text('Đặt súng này', 'Reserve this connector'),
      ),
    );
  }
}

class _BookingPage extends FlowPage {
  _BookingPage({
    required super.title,
    required List<Widget> children,
    super.backLocation,
    super.backTooltip,
  }) : super(
         children: [
           for (final child in children)
             Padding(padding: const EdgeInsets.only(bottom: 12), child: child),
         ],
       );
}
