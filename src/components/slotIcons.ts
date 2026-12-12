// The portal's palette of icons, glyph by glyph (@/lib/extensions names
// them), as chino-web's src/lib/icons.tsx draws them: a slot's button, and a
// page's item on **more**. Named imports keep the bundle to these.
import {
  Boxes,
  Clapperboard,
  Database,
  Download,
  FileText,
  Gauge,
  Globe,
  Image,
  LayoutGrid,
  Library,
  ListVideo,
  Music,
  Puzzle,
  Radar,
  Server,
  Settings,
  Tv,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { SlotIconName } from '@/lib/extensions';

export const SLOT_ICONS: Record<SlotIconName, LucideIcon> = {
  library: Library,
  radar: Radar,
  download: Download,
  tv: Tv,
  music: Music,
  clapperboard: Clapperboard,
  settings: Settings,
  'layout-grid': LayoutGrid,
  server: Server,
  boxes: Boxes,
  globe: Globe,
  wrench: Wrench,
  'file-text': FileText,
  image: Image,
  'list-video': ListVideo,
  users: Users,
  gauge: Gauge,
  database: Database,
  puzzle: Puzzle,
};
