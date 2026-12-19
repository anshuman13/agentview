import type { ComponentType } from 'react';
import Badge from './badge';
import Button from './button';
import Confirm from './overlays/confirm';
import EmptyState from './emptystate';
import Field from './forms/field';
import IconButton from './iconbutton';
import Menu from './overlays/menu';
import QuickPick from './overlays/quickpick';
import Skeleton from './skeleton';
import Stack from './stack';
import Inline from './inline';
import Text from './type/text';
import Heading from './type/heading';
import Link from './type/link';
import OneLine from './type/oneline';
import TextField from './forms/textfield';
import Select from './forms/select';
import Checkbox from './forms/checkbox';
import Switch from './forms/switch';
import RadioGroup from './forms/radiogroup';
import Dialog from './overlays/dialog';
import Popover from './overlays/popover';
import Tooltip from './overlays/tooltip';
import Toast from './overlays/toast';
import Tabs from './tabs';
import Table from './table';
import Avatar from './avatar';
import Progress from './progress';
import Spinner from './spinner';
import ListRow from './listrow';
import SectionHeader from './sectionheader';
import Pane from './pane';
import PageHeader from './pageheader';
import Toolbar from './toolbar';
import FormRow from './formrow';
import SegmentedControl from './forms/segmentedcontrol';
import FilterBar from './forms/filterbar';
import Token from './forms/token';
import Banner from './banner';
import Kbd from './kbd';
import LineChart from './charts/linechart';
import BarChart from './charts/barchart';
import ShareBar from './charts/sharebar';
import Sparkline from './charts/sparkline';
import Treemap from './charts/treemap';
import ChartParts from './charts/chartparts';
import SettingsRow from './forms/settingsrow';
import StatTile from './stats/stattile';
import Meter from './stats/meter';
import KeyValueList from './stats/keyvaluelist';
import TimelineRow from './stats/timelinerow';
import ApprovalCard from './stats/approvalcard';
import AskCard from './stats/askcard';
import Tile from './stats/tile';

// The live demo of each component page, by slug (docs.ts holds the rest of the page).
export const DEMOS: Record<string, ComponentType> = {
  button: Button,
  iconbutton: IconButton,
  field: Field,
  menu: Menu,
  badge: Badge,
  emptystate: EmptyState,
  skeleton: Skeleton,
  confirm: Confirm,
  quickpick: QuickPick,
  stack: Stack,
  inline: Inline,
  text: Text,
  heading: Heading,
  link: Link,
  oneline: OneLine,
  textfield: TextField,
  select: Select,
  checkbox: Checkbox,
  switch: Switch,
  radiogroup: RadioGroup,
  dialog: Dialog,
  popover: Popover,
  tooltip: Tooltip,
  toast: Toast,
  tabs: Tabs,
  table: Table,
  avatar: Avatar,
  progress: Progress,
  spinner: Spinner,
  listrow: ListRow,
  sectionheader: SectionHeader,
  pane: Pane,
  pageheader: PageHeader,
  toolbar: Toolbar,
  formrow: FormRow,
  segmentedcontrol: SegmentedControl,
  filterbar: FilterBar,
  token: Token,
  banner: Banner,
  kbd: Kbd,
  linechart: LineChart,
  barchart: BarChart,
  sharebar: ShareBar,
  sparkline: Sparkline,
  treemap: Treemap,
  chartparts: ChartParts,
  settingsrow: SettingsRow,
  stattile: StatTile,
  meter: Meter,
  keyvaluelist: KeyValueList,
  timelinerow: TimelineRow,
  approvalcard: ApprovalCard,
  askcard: AskCard,
  tile: Tile,
};
