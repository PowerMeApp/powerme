/** T245 wire shapes for Admin region management. IDs are strings. */
export interface Region {
  id: string;
  code: string;
  name: string;
  archived_at: string | null;
}

export interface RegionList {
  items: (Region & { site_count: number; operator_user_ids: string[] })[];
}

export interface RegionAssignment {
  operator_user_id: string;
  action: 'assign' | 'unassign';
}

export interface RegionAssignmentResult extends RegionAssignment {
  region_id: string;
  changed: boolean;
}
