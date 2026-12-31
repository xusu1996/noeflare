/**
 * Susie Unified Semantic Icon System (web/components/ui/icons.tsx)
 *
 * Powered by @phosphor-icons/react (MIT, cross-platform SF Symbols aesthetic).
 * Every navigation and utility icon automatically shifts optical weight:
 * - Inactive: crisp `regular` stroke with generous breathing room
 * - Active (inside Liquid Glass capsules): warm `fill` (or `duotone` for pulse/tasks)
 */
import React from 'react'
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  Cards,
  ChartBar,
  ChatCircleDots,
  CheckCircle,
  Compass,
  Cube,
  DotsThree,
  DotsThreeCircle,
  FolderSimple,
  MagnifyingGlass,
  PaperPlaneTilt,
  PenNib,
  Pulse,
  PushPinSimple,
  Sparkle,
  SquaresFour,
  Timer,
  Tray,
  UsersThree,
} from '@phosphor-icons/react'

export interface SemanticIconProps {
  active?: boolean
  size?: number
  className?: string
  style?: React.CSSProperties
}

function makeWeightedIcon(
  Comp: React.ComponentType<any>,
  activeWeight: 'fill' | 'duotone' | 'bold' = 'fill',
  inactiveWeight: 'regular' | 'light' = 'regular',
): React.FC<SemanticIconProps> {
  return function WeightedIcon({ active = false, size = 19, className, style }: SemanticIconProps) {
    return (
      <Comp
        size={size}
        weight={active ? activeWeight : inactiveWeight}
        className={className}
        style={style}
        aria-hidden="true"
      />
    )
  }
}

// ── Left Primary Rail Icons ────────────────────────────────────────────────
export const NavChatIcon = makeWeightedIcon(ChatCircleDots, 'fill')
export const NavStudioIcon = makeWeightedIcon(PenNib, 'fill')
export const NavMemoryIcon = makeWeightedIcon(Cards, 'fill')
export const NavDataIcon = makeWeightedIcon(ChartBar, 'fill')
export const NavPartnersIcon = makeWeightedIcon(UsersThree, 'fill')
export const NavExtensionsIcon = makeWeightedIcon(SquaresFour, 'fill')
export const NavAutomationIcon = makeWeightedIcon(Timer, 'fill')

export const NavMoreIcon: React.FC<SemanticIconProps> = ({ active = false, size = 19, className, style }) =>
  active
    ? <DotsThreeCircle size={size} weight="fill" className={className} style={style} aria-hidden="true" />
    : <DotsThree size={size} weight="bold" className={className} style={style} aria-hidden="true" />

// ── Right Utility Rail Icons ───────────────────────────────────────────────
export const UtilInboxIcon = makeWeightedIcon(Tray, 'fill')
export const UtilBrowserIcon = makeWeightedIcon(Compass, 'fill')
export const UtilTasksIcon = makeWeightedIcon(Pulse, 'bold', 'regular')
export const UtilFilesIcon = makeWeightedIcon(FolderSimple, 'fill')
export const UtilToolboxIcon = makeWeightedIcon(Cube, 'fill')

// ── Common Action Icons ────────────────────────────────────────────────────
export const PinIcon = makeWeightedIcon(PushPinSimple, 'fill')
export const SearchIcon = makeWeightedIcon(MagnifyingGlass, 'bold', 'regular')
export const SparkleIcon = makeWeightedIcon(Sparkle, 'fill')
export const SendIcon = makeWeightedIcon(PaperPlaneTilt, 'fill')
export const CheckCircleIcon = makeWeightedIcon(CheckCircle, 'fill')
export const ExpandIcon = makeWeightedIcon(ArrowsOutSimple, 'bold', 'regular')
export const CollapseIcon = makeWeightedIcon(ArrowsInSimple, 'bold', 'regular')
