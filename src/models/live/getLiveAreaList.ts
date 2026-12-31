export interface LiveChildAreaRaw {
  id: number | string
  parent_id?: number | string
  parent_name?: string
  name: string
  hot_status?: number
}

export interface LiveParentAreaRaw {
  id: number | string
  name: string
  list?: LiveChildAreaRaw[]
}

export interface LiveAreaListResult {
  code: number
  message?: string
  msg?: string
  data?:
    | {
        data?: LiveParentAreaRaw[]
      }
    | LiveParentAreaRaw[]
}

export interface LiveAreaChild {
  id: number
  parentId: number
  name: string
}

export interface LiveAreaParent {
  id: number
  name: string
  list: LiveAreaChild[]
}

export interface LiveAreaSelection {
  parentAreaId: number
  areaId: number
  parentName: string
  areaName: string
}
