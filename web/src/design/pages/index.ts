import type { ComponentType } from 'react';
import AskRow from './askrow';
import Badge from './badge';
import Button from './button';
import Card from './card';
import Chip from './chip';
import Confirm from './confirm';
import EmptyState from './emptystate';
import Field from './field';
import IconButton from './iconbutton';
import Menu from './menu';
import Panel from './panel';
import QuickPick from './quickpick';
import Row from './row';
import Section from './section';
import Skeleton from './skeleton';
import Stack from './stack';
import Inline from './inline';
import Text from './text';
import Heading from './heading';
import Link from './link';
import TextField from './textfield';
import Select from './select';
import Checkbox from './checkbox';
import Switch from './switch';
import RadioGroup from './radiogroup';
import Dialog from './dialog';
import Popover from './popover';
import Tooltip from './tooltip';
import Toast from './toast';
import Tabs from './tabs';
import Table from './table';
import Avatar from './avatar';
import Progress from './progress';
import Spinner from './spinner';
import ListRow from './listrow';
import SectionHeader from './sectionheader';
import DlButton from './dlbutton';
import DlIconButton from './dliconbutton';
import SegmentedControl from './segmentedcontrol';
import FilterBar from './filterbar';

// The live demo of each component page, by slug (docs.ts holds the rest of the page).
export const DEMOS: Record<string, ComponentType> = {
  button: Button,
  iconbutton: IconButton,
  chip: Chip,
  field: Field,
  menu: Menu,
  row: Row,
  askrow: AskRow,
  panel: Panel,
  card: Card,
  badge: Badge,
  emptystate: EmptyState,
  skeleton: Skeleton,
  section: Section,
  confirm: Confirm,
  quickpick: QuickPick,
  stack: Stack,
  inline: Inline,
  text: Text,
  heading: Heading,
  link: Link,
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
  dlbutton: DlButton,
  dliconbutton: DlIconButton,
  segmentedcontrol: SegmentedControl,
  filterbar: FilterBar,
};
