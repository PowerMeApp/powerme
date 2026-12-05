import '../../../core/api/driver_account_response.dart';
import '../../../core/api/driver_api_exception.dart';
import '../../../core/api/driver_api_session.dart';
import '../domain/driver_profile.dart';
import '../domain/profile_repository.dart';
import '../domain/profile_input.dart';

class ApiProfileRepository
    implements
        ProfileRepository,
        PersonalProfileRepository,
        RefreshableProfileRepository,
        VehicleManagementRepository {
  ApiProfileRepository(this._session);

  final DriverApiSession _session;
  // Retain vehicle identities when only the local language changes.
  DriverAccountResponse? _account;
  DriverProfile _snapshot = DriverProfile.empty;

  @override
  DriverProfile read() => _profile(_session.account);

  @override
  Future<DriverProfile> refresh() async =>
      _profile(await _session.refreshAccount());

  DriverProfile _profile(DriverAccountResponse? account) {
    if (identical(account, _account)) return _snapshot;
    _account = account;
    return _snapshot = account == null
        ? DriverProfile.empty.withLanguage(_snapshot.language)
        : _map(account);
  }

  DriverProfile _map(DriverAccountResponse account) => DriverProfile(
    displayName: account.fullName,
    email: account.email,
    phoneNumber: account.phoneNumber,
    language: _snapshot.language,
    vehicles: List.unmodifiable(
      account.vehicles.map(
        (vehicle) => Vehicle(
          id: vehicle.id,
          brand: vehicle.brand,
          model: vehicle.model,
          connectors: [vehicle.connector],
          plateNumber: vehicle.plate,
          batteryCapacityKwh: vehicle.batteryCapacityKwh,
          ratedRangeKm: vehicle.ratedRangeKm,
          maxDcKw: vehicle.maxDcKw,
          maxAcKw: vehicle.maxAcKw,
          imageUrl: vehicle.imageUrl,
          imageCredit: vehicle.imageCredit,
        ),
      ),
    ),
    selectedVehicleId: account.vehicles
        .where((vehicle) => vehicle.isDefault)
        .firstOrNull
        ?.id,
  );

  @override
  DriverProfile selectLanguage(AppLanguage language) {
    final profile = read();
    return _snapshot = profile.language == language
        ? profile
        : profile.withLanguage(language);
  }

  @override
  Future<DriverProfile> loadPersonalProfile() async {
    try {
      return _profile(await _session.readProfile());
    } on DriverApiException catch (error) {
      throw ProfileException(
        error.problem == DriverApiProblem.malformed
            ? ProfileFailure.invalidData
            : ProfileFailure.loadFailed,
      );
    }
  }

  @override
  Future<DriverProfile> updatePersonalProfile(String name, String phone) {
    final normalizedPhone = profilePhoneNumber(phone);
    if (!isProfileNameInput(name) ||
        (phone.trim().isNotEmpty && normalizedPhone == null)) {
      throw const ProfileException(ProfileFailure.invalid);
    }
    final current = read();
    final fields = <String, Object?>{
      if (name.trim() != current.displayName) 'full_name': name.trim(),
      if (normalizedPhone != current.phoneNumber)
        'phone_number': normalizedPhone,
    };
    if (fields.isEmpty) return Future.value(current);
    return _change(() => _session.updateProfile(fields));
  }

  @override
  Future<DriverProfile> updateName(String name, int revision) =>
      updatePersonalProfile(name, read().phoneNumber ?? '');

  @override
  Future<DriverProfile> saveVehicle(
    VehicleDraft draft,
    String? id,
    int revision,
  ) async => _unavailable();

  @override
  Future<List<VehicleModel>> listModels() async => [
    for (final model in await _session.listVehicleModels())
      VehicleModel(
        id: model.modelId,
        brand: model.brand,
        model: model.model,
        connector: model.connector,
        batteryCapacityKwh: model.batteryCapacityKwh,
        ratedRangeKm: model.ratedRangeKm,
        maxDcKw: model.maxDcKw,
        maxAcKw: model.maxAcKw,
        imageUrl: model.imageUrl,
        imageCredit: model.imageCredit,
      ),
  ];

  @override
  Future<DriverProfile> addVehicle(VehicleRegistration registration) {
    if (!VehicleRegistration.acceptsPlate(registration.plateNumber)) {
      throw const ProfileException(ProfileFailure.invalidPlate);
    }
    return _change(
      () => _session.addVehicle(
        plateNumber: registration.plateNumber,
        modelId: registration.modelId,
        makeDefault: registration.makeDefault,
      ),
    );
  }

  @override
  Future<DriverProfile> removeVehicle(String id, int revision) =>
      _change(() => _session.removeVehicle(id), targetsExistingVehicle: true);

  @override
  Future<DriverProfile> selectVehicle(String id, int revision) => _change(
    () => _session.setDefaultVehicle(id),
    targetsExistingVehicle: true,
  );

  Future<DriverProfile> _change(
    Future<DriverAccountResponse> Function() write, {
    bool targetsExistingVehicle = false,
  }) async {
    try {
      return _profile(await write());
    } on DriverApiException catch (error) {
      throw ProfileException(switch (error) {
        DriverApiException(problem: DriverApiProblem.accountRefreshRequired) =>
          ProfileFailure.mutationNeedsRefresh,
        DriverApiException(status: 409, code: 'phone_taken') =>
          ProfileFailure.phoneTaken,
        DriverApiException(status: 400, code: 'invalid_input') =>
          ProfileFailure.invalid,
        DriverApiException(status: 400, code: 'invalid_plate_number') =>
          ProfileFailure.invalidPlate,
        DriverApiException(status: 400, code: 'unknown_vehicle_model') =>
          ProfileFailure.unknownModel,
        DriverApiException(status: 409, code: 'plate_taken') =>
          ProfileFailure.plateTaken,
        DriverApiException(status: 409, code: 'vehicle_in_use') =>
          ProfileFailure.vehicleInUse,
        DriverApiException(status: 404, code: 'not_found')
            when targetsExistingVehicle =>
          ProfileFailure.vehicleMissing,
        DriverApiException(problem: DriverApiProblem.ended) =>
          ProfileFailure.unavailable,
        DriverApiException(status: final int status)
            when status >= 400 && status < 500 =>
          ProfileFailure.unavailable,
        _ => ProfileFailure.mutationUnconfirmed,
      });
    }
  }

  Never _unavailable() =>
      throw const ProfileException(ProfileFailure.unavailable);
}
