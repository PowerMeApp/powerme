/** Navigation icons, from Tabler (outlined, stroke 1.8 like the app's Material outlined set). */
import {
  IconAlertTriangle,
  IconBolt,
  IconBox,
  IconChargingPile,
  IconCar,
  IconCash,
  IconCreditCard,
  IconLayoutDashboard,
  IconListCheck,
  IconLogout,
  IconMapPin,
  IconPlug,
  IconReceipt,
  IconReportMoney,
  IconTag,
  IconTopologyStar3,
  IconUsers,
} from '@tabler/icons-react';

const ICONS = {
  dashboard: IconLayoutDashboard,
  logout: IconLogout,
  alert: IconAlertTriangle,
  network: IconTopologyStar3,
  plug: IconPlug,
  station: IconChargingPile,
  sessions: IconListCheck,
  charging: IconBolt,
  revenue: IconReportMoney,
  card: IconCreditCard,
  car: IconCar,
  tag: IconTag,
  receipt: IconReceipt,
  cash: IconCash,
  users: IconUsers,
  site: IconMapPin,
  model: IconBox,
} as const;

export function Icon({ name, size = 18 }: { name: keyof typeof ICONS; size?: number }) {
  const C = ICONS[name];
  return <C size={size} stroke={1.8} aria-hidden="true" />;
}
