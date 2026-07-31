import type { Dict } from 'koishi'
import { h } from 'koishi'

const ORIGINS_ELEMENT = 'nekoil:origins'

export type OriginBearingMediaType =
  | 'img'
  | 'nekoil:failedimg'
  | 'nekoil:oversizedimg'

export const filterOriginChildren = (children: readonly h[]): h[] =>
  children.filter((child) => child.type !== ORIGINS_ELEMENT)

export const createMediaElementWithoutOrigins = (
  type: OriginBearingMediaType,
  attrs: Dict,
  children: readonly h[],
): h => h(type, attrs, filterOriginChildren(children))

const buildOriginsStripper =
  (type: OriginBearingMediaType) => (attrs: Dict, children: h[]) =>
    createMediaElementWithoutOrigins(type, attrs, children)

const mediaOriginsStrippers = {
  img: buildOriginsStripper('img'),
  'nekoil:failedimg': buildOriginsStripper('nekoil:failedimg'),
  'nekoil:oversizedimg': buildOriginsStripper('nekoil:oversizedimg'),
}

export const sanitizeMediaOrigins = (content: string): string =>
  h.transform(content, mediaOriginsStrippers)
