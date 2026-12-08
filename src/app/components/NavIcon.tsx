import {
  Bell,
  Home,
  LogOut,
  MessageCircle,
  Search,
  Send,
  UserRound,
  Users,
} from 'lucide-react';

export type NavIconName =
  | 'home'
  | 'search'
  | 'new-message'
  | 'profile'
  | 'notifications'
  | 'messages'
  | 'users'
  | 'logout';

const icons = {
  home: Home,
  search: Search,
  'new-message': Send,
  profile: UserRound,
  notifications: Bell,
  messages: MessageCircle,
  users: Users,
  logout: LogOut,
};

export default function NavIcon({ name }: { name: NavIconName }) {
  const Icon = icons[name];
  return <Icon aria-hidden="true" focusable="false" />;
}
