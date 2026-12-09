# EVE Online bracket icons

The signature groups' icons (the Signatures list, the signature editor and its menu), as the game
draws them in space, 16 × 16 px:

| File           | Group    | Source file in the collection                                       |
| -------------- | -------- | ------------------------------------------------------------------- |
| `combat.png`   | Combat   | `Icons/items/Brackets/combatSite_16.png`                            |
| `data.png`     | Data     | `Icons/items/Brackets/data_Site_16.png`                             |
| `relic.png`    | Relic    | `Icons/items/Brackets/relic_Site_16.png`                            |
| `ore.png`      | Ore      | `Icons/items/Brackets/ore_Site_16.png`                              |
| `gas.png`      | Gas      | `Icons/items/Brackets/harvestableCloud.png` (the gas cloud bracket) |
| `wormhole.png` | Wormhole | `Icons/items/Brackets/wormhole.png`                                 |

Source: CCP Games' Image Export Collection, Uprising V21.03 icons
(https://web.ccpgamescdn.com/aws/developers/Uprising_V21.03_Icons.zip, listed on
https://developers.eveonline.com as the Image Export Collection). Copied unchanged.

## Tint masks (`tint/`)

The Signatures list colours each icon by how far it was scanned, as the game does, through a CSS
mask over the scan colour. A mask uses only opacity, so `tint/` holds the same glyphs made for it:
each pixel white, its opacity the source's opacity times its grey (the game multiplies the tint by
the grey), scaled so the brightest pixel is fully opaque. The baked black drop shadow (grey 0) drops
out; as a plain alpha mask it showed as a second copy one pixel down and right.

CCP ships these bracket glyphs only at 16 px (EVE client build 3798390, `res:/UI/Texture/Shared/
Brackets/`). The client's 32 px Photon icons (`res:/UI/Texture/eveicon/category_icons/
combat_sites_32px.png`, `wormholes_32px.png`) are redrawn glyphs and exist for two groups only, so
they are not used. `@2x` and `@3x` are the 16 px masks scaled 2 and 3 times with nearest-neighbour:
the same pixels, sharp on 2x and 3x screens.

EVE Online and all related images are the property of CCP hf. Their use here falls under the CCP
Developer License Agreement (https://developers.eveonline.com/license-agreement), which permits
third-party tools for EVE Online to use them.
