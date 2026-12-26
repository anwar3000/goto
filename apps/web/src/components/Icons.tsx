import { BatteryCharging, BriefcaseBusiness, Bus, Camera, Coffee, Folder, Fuel, GraduationCap, Heart, Hospital, Hotel, House, Landmark, MapPin, Mountain, Plane, Route, ShoppingBag, SquareParking, Star, Tent, TreePalm, Utensils, Waves, type LucideIcon } from 'lucide-react';

/** Icons a folder or place can wear. The key is what gets stored. */
export const ICONS: Record<string, LucideIcon> = {
  pin: MapPin, folder: Folder, star: Star, heart: Heart, home: House, work: BriefcaseBusiness, hotel: Hotel, food: Utensils, cafe: Coffee, ev: BatteryCharging, fuel: Fuel,
  parking: SquareParking, sight: Camera, landmark: Landmark, camp: Tent, mountain: Mountain, beach: Waves, palm: TreePalm, shop: ShoppingBag, hospital: Hospital, airport: Plane, bus: Bus, school: GraduationCap, road: Route,
};
/** Chosen to stay readable with a white symbol on top. */
export const COLORS = ['#00704A', '#1D5FA8', '#7A4FBF', '#B0287A', '#B42318', '#C2410C', '#8A5A2B', '#4D7C0F', '#00758F', '#475569'];
export const DEFAULT_COLOR = '#00704A';

export function Badge({ icon, color, size = 28 }: { icon?: string; color?: string; size?: number }) {
  const I = ICONS[icon ?? 'pin'] ?? MapPin;
  return <span className="inline-flex shrink-0 items-center justify-center rounded-md text-white" style={{ background: color ?? DEFAULT_COLOR, width: size, height: size }}><I size={size * 0.6} strokeWidth={2.4} aria-hidden /></span>;
}
