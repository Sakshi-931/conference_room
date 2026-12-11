export type MeetingStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED';

export interface MeetingStatusOption {
  code: MeetingStatus;
  label: string;
}

export type AvailabilityStatus = 'AVAILABLE' | 'UNAVAILABLE';

export type UserRole = 'EMPLOYEE' | 'SUPER_ADMIN';

export interface MasterLookupItem {
  id: string;
  category: string;
  code: string;
  label: string;
  sortOrder: number;
  isActive: boolean;
  metadata: Record<string, unknown>;
}

export interface NavItem {
  id: string;
  code: string;
  label: string;
  route: string;
  icon: string;
  exact: boolean;
  section: string;
  sortOrder: number;
  roles?: UserRole[];
}

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  initials?: string;
  avatarUrl?: string | null;
  createdAt: string;
}

export interface Meeting {
  id: string;
  roomId: string;
  userId?: string;
  requesterName?: string;
  projectName: string;
  fromTime: string;
  toTime: string;
  description: string;
  leadName: string;
  status: MeetingStatus;
  rejectionReason?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMeetingRequest {
  roomId: string;
  projectName: string;
  fromTime: string;
  toTime: string;
  description: string;
  leadName: string;
  status?: MeetingStatus;
}

export interface UpdateMeetingRequest {
  roomId: string;
  projectName: string;
  fromTime: string;
  toTime: string;
  description: string;
  leadName: string;
  status?: MeetingStatus;
}

export interface ConferenceRoom {
  id: string;
  name: string;
  isActive?: boolean;
  capacity?: number | null;
}

export interface RunningProject {
  id: string;
  name: string;
  isActive?: boolean;
  createdAt: string;
}

export interface DashboardSummary {
  totalCount: number;
  pendingCount: number;
  confirmedCount: number;
  upcomingConfirmedCount: number;
  cancelledOrRejectedCount: number;
}

export interface AvailabilityResult {
  status: AvailabilityStatus;
  conflictingMeeting?: Meeting;
}
