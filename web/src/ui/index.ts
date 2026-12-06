// The UI library: features import components from here, never from a file inside ui/ (ui/index.test.ts).
import type { ComponentProps } from 'react';
import { Badge } from './Badge';
import { Confirm } from './overlays/Confirm';
import { Menu, MenuItem, MoreMenu } from './overlays/Menu';
import { EmptyState, SearchBox } from './EmptyState';
import { Listbox, Overlay, QuickPick } from './overlays/QuickPick';
import { Loading, LoadingBar, Skeleton } from './Skeleton';
import { Inline, Stack } from './Layout';
import { Heading, Link, Text } from './Text';
import { Checkbox, FieldFrame, Radio, RadioGroup, Select, Switch, TextField } from './Forms';
import { Dialog } from './overlays/Dialog';
import { Popover } from './overlays/Popover';
import { Tooltip } from './overlays/Tooltip';
import { Toast, Toaster } from './overlays/Toast';
import { Avatar, Progress, Spinner, Table, TabPanel, Tabs } from './Data';
import { ListRow, RowList } from './ListRow';
import { SectionHeader } from './SectionHeader';
import { Button, CopyButton, IconButton, Pressable, ShowAll, ShowToggle, SplitButton } from './Button';
import { SegmentedControl } from './SegmentedControl';
import { FilterBar, FilterChip, TokenField } from './FilterBar';

export { Badge, LABEL_ON, type BadgeSpec } from './Badge';
export { Confirm, type ConfirmRequest } from './overlays/Confirm';
export { Menu, MenuItem, MenuSeparator, MoreMenu } from './overlays/Menu';
export { EmptyState, SearchBox } from './EmptyState';
export { Listbox, Overlay, QuickPick } from './overlays/QuickPick';
export { Loading, LoadingBar, Skeleton } from './Skeleton';
export { cssVars, GAPS, Inline, Stack, type Gap } from './Layout';
export { Heading, Link, Text, type HeadingRole, type TextRole, type TextTone } from './Text';
export {
  Checkbox,
  FieldFrame,
  Radio,
  RadioGroup,
  Select,
  Switch,
  TextField,
  type ChoiceSize,
  type FieldSize,
  type RadioOption,
  type SelectOption,
} from './Forms';
export { Dialog } from './overlays/Dialog';
export { Popover, type Placement, type PopoverTrigger } from './overlays/Popover';
export { placeTip, Tooltip, TOOLTIP_DELAY, TOOLTIP_SKIP, showsTooltip } from './overlays/Tooltip';
export {
  hideToast,
  Toast,
  TOAST_MS,
  toast,
  Toaster,
  useToast,
  type ToastItem,
  type ToastOptions,
  type ToastTone,
} from './overlays/Toast';
export {
  Avatar,
  initials,
  Progress,
  Spinner,
  Table,
  tabId,
  TabPanel,
  tabPanelId,
  Tabs,
  type TabItem,
  type TableColumn,
} from './Data';
export { ListRow, RowList } from './ListRow';
export { SectionHeader, sectionCount } from './SectionHeader';
export { Button, CopyButton, IconButton, Pressable, ShowAll, ShowToggle, SplitButton } from './Button';
export { SegmentedControl, type SegmentOption } from './SegmentedControl';
export { FilterBar, FilterChip, joinFilters, splitFilters, TokenField, type Filter } from './FilterBar';
export * from './a11y';

export type BadgeProps = ComponentProps<typeof Badge>;
export type ButtonProps = ComponentProps<typeof Button>;
export type IconButtonProps = ComponentProps<typeof IconButton>;
export type ShowAllProps = ComponentProps<typeof ShowAll>;
export type ShowToggleProps = ComponentProps<typeof ShowToggle>;
export type PressableProps = ComponentProps<typeof Pressable>;
export type ConfirmProps = ComponentProps<typeof Confirm>;
export type MenuProps = ComponentProps<typeof Menu>;
export type MenuItemProps = ComponentProps<typeof MenuItem>;
export type MoreMenuProps = ComponentProps<typeof MoreMenu>;
export type EmptyStateProps = ComponentProps<typeof EmptyState>;
export type SearchBoxProps = ComponentProps<typeof SearchBox>;
export type QuickPickProps = ComponentProps<typeof QuickPick>;
export type OverlayProps = ComponentProps<typeof Overlay>;
export type ListboxProps = ComponentProps<typeof Listbox>;
export type LoadingProps = ComponentProps<typeof Loading>;
export type SkeletonProps = ComponentProps<typeof Skeleton>;
export type LoadingBarProps = ComponentProps<typeof LoadingBar>;
export type StackProps = ComponentProps<typeof Stack>;
export type InlineProps = ComponentProps<typeof Inline>;
export type TextProps = ComponentProps<typeof Text>;
export type HeadingProps = ComponentProps<typeof Heading>;
export type LinkProps = ComponentProps<typeof Link>;
export type FieldFrameProps = ComponentProps<typeof FieldFrame>;
export type TextFieldProps = ComponentProps<typeof TextField>;
export type SelectProps = ComponentProps<typeof Select>;
export type CheckboxProps = ComponentProps<typeof Checkbox>;
export type SwitchProps = ComponentProps<typeof Switch>;
export type RadioProps = ComponentProps<typeof Radio>;
export type RadioGroupProps = ComponentProps<typeof RadioGroup>;
export type DialogProps = ComponentProps<typeof Dialog>;
export type PopoverProps = ComponentProps<typeof Popover>;
export type TooltipProps = ComponentProps<typeof Tooltip>;
export type ToastProps = ComponentProps<typeof Toast>;
export type ToasterProps = ComponentProps<typeof Toaster>;
export type TabsProps = ComponentProps<typeof Tabs>;
export type TabPanelProps = ComponentProps<typeof TabPanel>;
export type TableProps = ComponentProps<typeof Table>;
export type AvatarProps = ComponentProps<typeof Avatar>;
export type ProgressProps = ComponentProps<typeof Progress>;
export type SpinnerProps = ComponentProps<typeof Spinner>;
export type ListRowProps = ComponentProps<typeof ListRow>;
export type RowListProps = ComponentProps<typeof RowList>;
export type SectionHeaderProps = ComponentProps<typeof SectionHeader>;
export type CopyButtonProps = ComponentProps<typeof CopyButton>;
export type SplitButtonProps = ComponentProps<typeof SplitButton>;
export type SegmentedControlProps = ComponentProps<typeof SegmentedControl>;
export type FilterBarProps = ComponentProps<typeof FilterBar>;
export type FilterChipProps = ComponentProps<typeof FilterChip>;
export type TokenFieldProps = ComponentProps<typeof TokenField>;
