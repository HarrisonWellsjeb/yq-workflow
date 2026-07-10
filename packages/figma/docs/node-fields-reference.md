# Figma 节点 JSON 字段速查

> 基于 `@figma/rest-api-spec@0.41.0` 类型定义 + 实际 API 数据验证。
> 用途：当 skill / agent 需要解析 Figma 设计稿数据时的字段参考。

## 数据来源

通过 `@yq-workflow/figma` 的 `request()` 调用 Figma REST API：

```ts
// 拉取指定节点（含 geometry）
const data = await request<GetFileNodesResponse>(
  `/files/${fileKey}/nodes?ids=${nodeId}&geometry=paths&depth=10`,
)
const document = data.nodes[nodeId].document // 节点树根
```

### 顶层结构（`GetFileNodesResponse`）

```
{
  name, lastModified, version, editorType,  // 文件元信息
  thumbnailUrl,        // 整个文件缩略图
  nodes: { "110:6230": { document: <Node>, ... } }  // 按请求的 nodeId 分组
}
```

`nodes[nodeId].document` 是一棵**节点树**，根节点类型由实际内容决定（CANVAS / FRAME / INSTANCE 等）。

---

## 节点类型（`type` 字段，26 种）

实际设计稿中常见的 6 种：

| type         | 说明                            | 典型特征                                                     |
| ------------ | ------------------------------- | ------------------------------------------------------------ |
| **CANVAS**   | 画布/页面（文件里的一页）       | `children`, `backgroundColor`                                |
| **FRAME**    | 容器/画板（最常用，≈ HTML div） | `children`, `layoutMode`, `fills`, auto-layout 全家桶        |
| **INSTANCE** | 组件实例（= 引用的组件）        | 同 FRAME + `componentId`, `componentProperties`, `overrides` |
| **TEXT**     | 文本图层                        | `characters`, `style`(字体样式), `styleOverrideTable`        |
| **VECTOR**   | 矢量路径（图标等）              | `fillGeometry`, `strokeGeometry`                             |
| **GROUP**    | 分组（无样式，仅组织层级）      | `children`                                                   |

其他：COMPONENT / COMPONENT_SET / RECTANGLE / LINE / ELLIPSE / STAR / REGULAR_POLYGON / BOOLEAN_OPERATION / SECTION / SLICE / STICKY / TABLE / CONNECTOR / EMBED / LINK_UNFURL / WIDGET / TEXT_PATH / TRANSFORM_GROUP / WASHI_TAPE / SHAPE_WITH_TEXT / TABLE_CELL

---

## 通用字段（`IsLayerTrait` — 所有节点都有）

| 字段             | 类型                                   | 含义                                    |
| ---------------- | -------------------------------------- | --------------------------------------- |
| `id`             | string                                 | 节点在文档内的唯一 ID                   |
| `name`           | string                                 | 用户在 Figma 里给图层起的名字           |
| `type`           | string                                 | 节点类型（见上表）                      |
| `visible`        | boolean?                               | 是否在画布上可见                        |
| `locked`         | boolean?                               | 是否锁定（不可编辑）                    |
| `scrollBehavior` | `SCROLLS` / `FIXED` / `STICKY_SCROLLS` | 滚动行为                                |
| `rotation`       | number?                                | 旋转角度（非 0 时出现）                 |
| `blendMode`      | BlendMode                              | 混合模式（NORMAL / MULTIPLY / SCREEN…） |
| `boundVariables` | object?                                | 绑定的 Figma 变量（设计 token）         |

---

## 布局字段（`HasLayoutTrait`）

| 字段                     | 类型                                     | 含义                                                                  |
| ------------------------ | ---------------------------------------- | --------------------------------------------------------------------- |
| `absoluteBoundingBox`    | `{x, y, width, height}`                  | 绝对坐标边界框（最常用——知道元素在哪/多大）                           |
| `absoluteRenderBounds`   | Rectangle?                               | 含阴影/粗描边的实际渲染边界                                           |
| `constraints`            | `{vertical, horizontal}`                 | 相对父容器的布局约束（TOP / BOTTOM / CENTER / LEFT / RIGHT / SCALE…） |
| `relativeTransform`      | number[][]                               | 2D 变换矩阵（仅 `geometry=paths` 时返回）                             |
| `size`                   | `{x, y}`                                 | 宽高（仅 geometry=paths）                                             |
| `layoutAlign`            | `INHERIT`/`STRETCH`/`MIN`/`CENTER`/`MAX` | auto-layout 子元素对齐                                                |
| `layoutGrow`             | 0 / 1                                    | 0=固定尺寸 / 1=拉伸                                                   |
| `layoutSizingHorizontal` | `FIXED` / `HUG` / `FILL`                 | 水平尺寸策略                                                          |
| `layoutSizingVertical`   | `FIXED` / `HUG` / `FILL`                 | 垂直尺寸策略                                                          |

---

## Auto-layout 字段（`HasFramePropertiesTrait` — FRAME / INSTANCE / GROUP / COMPONENT 专有）

> **关键**：这些字段是 Figma auto-layout 的直接映射，和 CSS flexbox 几乎一一对应。
> 开发还原设计稿时这是核心。

| 字段                           | 含义                                                   | CSS 对应                        |
| ------------------------------ | ------------------------------------------------------ | ------------------------------- |
| `layoutMode`                   | `NONE` / `HORIZONTAL` / `VERTICAL` / `GRID`            | `display: flex; flex-direction` |
| `primaryAxisAlignItems`        | `MIN` / `CENTER` / `MAX` / `SPACE_BETWEEN`             | `justify-content`               |
| `counterAxisAlignItems`        | `MIN` / `CENTER` / `MAX` / `BASELINE`                  | `align-items`                   |
| `paddingTop/Right/Bottom/Left` | 内边距                                                 | `padding-*`                     |
| `itemSpacing`                  | 子元素间距                                             | `gap`                           |
| `layoutWrap`                   | `NO_WRAP` / `WRAP`                                     | `flex-wrap`                     |
| `clipsContent`                 | 是否裁剪超出边界的内容                                 | `overflow: hidden`              |
| `overflowDirection`            | `HORIZONTAL_SCROLLING` / `VERTICAL_SCROLLING` / `NONE` | `overflow`                      |
| `primaryAxisSizingMode`        | `FIXED` / `AUTO`                                       | 主轴尺寸                        |
| `counterAxisSizingMode`        | `FIXED` / `AUTO`                                       | 交叉轴尺寸                      |

---

## 样式字段

### 填充 / 描边（`HasGeometryTrait` + `MinimalStrokesTrait`）

| 字段                   | 类型                            | 含义                                      |
| ---------------------- | ------------------------------- | ----------------------------------------- |
| `fills`                | Paint[]                         | 填充数组                                  |
| `strokes`              | Paint[]                         | 描边（同 fills 结构）                     |
| `strokeWeight`         | number                          | 描边粗细                                  |
| `strokeAlign`          | `INSIDE` / `OUTSIDE` / `CENTER` | 描边位置                                  |
| `strokeJoin`           | `MITER` / `BEVEL` / `ROUND`     | 描边拐角                                  |
| `cornerRadius`         | number?                         | 圆角半径                                  |
| `rectangleCornerRadii` | number[4]?                      | 四角独立圆角（左上 / 右上 / 右下 / 左下） |
| `effects`              | Effect[]                        | 效果数组                                  |

**Paint 结构**（fills / strokes 元素）：

```ts
{
  type: 'SOLID' | 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL' | 'GRADIENT_ANGULAR' | 'GRADIENT_DIAMOND' | 'IMAGE' | 'PATTERN',
  visible: boolean,       // 是否可见
  opacity: number,        // 不透明度 0-1
  blendMode: BlendMode,   // 混合模式
  // SOLID 专属：
  color: { r, g, b, a },  // RGBA，值域 0-1
  // GRADIENT_* 专属：
  gradientStops: [{ position, color: {r,g,b,a} }],
  gradientHandlePositions: [{ x, y }],
  // IMAGE 专属：
  imageRef: string,       // 图片 hash
  scaleMode: 'FILL' | 'FIT' | 'CROP' | 'TILE',
}
```

**Effect 结构**：

| type              | 含义                                               |
| ----------------- | -------------------------------------------------- |
| `DROP_SHADOW`     | 外阴影（含 `offset`, `radius`, `spread`, `color`） |
| `INNER_SHADOW`    | 内阴影                                             |
| `LAYER_BLUR`      | 图层模糊                                           |
| `BACKGROUND_BLUR` | 背景模糊                                           |

### 文本样式（`TypeStyle` — TEXT 节点的 `style` 字段）

| 字段                  | 示例值                                              | 含义          |
| --------------------- | --------------------------------------------------- | ------------- |
| `fontFamily`          | `"PingFang SC"`                                     | 字体族        |
| `fontPostScriptName`  | `"PingFangSC-Regular"`                              | PostScript 名 |
| `fontStyle`           | `"Regular"`                                         | 字体样式名    |
| `fontWeight`          | `400`                                               | 字重          |
| `fontSize`            | `24`                                                | 字号 (px)     |
| `textAlignHorizontal` | `LEFT` / `CENTER` / `RIGHT` / `JUSTIFIED`           | 水平对齐      |
| `textAlignVertical`   | `TOP` / `CENTER` / `BOTTOM`                         | 垂直对齐      |
| `lineHeightPx`        | `33.6`                                              | 行高 (px)     |
| `lineHeightPercent`   | `100`                                               | 行高百分比    |
| `lineHeightUnit`      | `INTRINSIC_%` / `PIXELS` / `PERCENT`                | 行高单位      |
| `letterSpacing`       | `0`                                                 | 字间距 (px)   |
| `textAutoResize`      | `NONE` / `WIDTH_AND_HEIGHT` / `HEIGHT` / `TRUNCATE` | 文本自适应    |
| `textCase`            | `ORIGINAL` / `UPPER` / `LOWER` / `TITLE`            | 大小写        |
| `textDecoration`      | `NONE` / `STRIKETHROUGH` / `UNDERLINE`              | 装饰线        |

---

## INSTANCE 专有字段

| 字段                  | 类型                          | 含义                 |
| --------------------- | ----------------------------- | -------------------- |
| `componentId`         | string                        | 源组件的节点 ID      |
| `componentProperties` | `{[name]: ComponentProperty}` | 组件属性当前值       |
| `overrides`           | Overrides[]                   | 实例上直接覆盖的字段 |
| `isExposedInstance`   | boolean?                      | 是否暴露给父组件     |

**ComponentProperty 结构**：

```ts
{
  type: 'BOOLEAN' | 'TEXT' | 'INSTANCE_SWAP' | 'VARIANT',
  value: string | boolean,  // 当前值
}
```

---

## 实际数据示例

### `110:6230` — INSTANCE 节点（简单组件实例）

```
INSTANCE ".[EASY-DOCS]Paragraph"
├─ componentProperties: { content: { type:"TEXT", value:"l SQL校验" } }
├─ fills: [{ type:"SOLID", color:{1,1,1,1}, visible:false }]   ← 白色填充但隐藏
├─ absoluteBoundingBox: { x:-1604, y:1541, width:1288, height:66 }
├─ layoutMode / padding / itemSpacing                          ← auto-layout
└─ children[0]:
     TEXT "Paragraph"
     ├─ characters: "l SQL校验"
     ├─ style: { fontFamily:"PingFang SC", fontSize:24, fontWeight:400 }
     └─ fills: [{ color:{0.1,0.1,0.1,1} }]                     ← 深灰文字
```

### `41:2` — CANVAS 节点（整页设计稿）

```
CANVAS "[LTNQ-18223]兼容 GoldenDB 数据源"
├─ backgroundColor: { r,g,b,a }
├─ FRAME "添加数据源-GaussDB"
│   └─ FRAME "DataSourceDialog"
│       ├─ TEXT "添加 GaussDB 数据源"          ← 标题
│       ├─ FRAME "Container" (Tab 栏)
│       │   └─ TEXT: "基本信息"/"权限设置"/"高级选项"/"数据库"/"SQL 校验"
│       ├─ FRAME "BasicInfoPanel" (表单)
│       │   └─ FormRow: "*数据源名称：" / "*主机地址：" / "*端口：8000" ...
│       └─ FRAME (按钮): "取消" / "确定"
├─ FRAME "添加数据源" (列表页)
│   └─ FRAME "Table" → Table Row[]: GoldenDB/infor109/mysql_80_test ...
├─ FRAME "添加数据源-GoldenDB-高级选项"
│   └─ AdvancedPanelGoldenDB: 修改行数限制/下载行数限制/连接超时/Toggle 开关...
└─ FRAME "工作台-GoldenDB"
    └─ Sidebar + SqlEditor + OutputPanel
```

---

## 开发还原要点

1. **auto-layout → flexbox**：`layoutMode` 定方向，`primaryAxisAlignItems`→justify-content，`counterAxisAlignItems`→align-items，`itemSpacing`→gap，`padding*`→padding。这是设计稿转代码最核心的映射。
2. **TEXT 节点**：`characters` 是文字内容，`style` 是完整字体样式——直接映射 CSS font 属性。
3. **颜色**：`fills[].color` 是 0-1 浮点 RGBA，需转 0-255 或 hex（`Math.round(r*255)`）。
4. **组件实例**：`componentProperties` 暴露了设计者定义的可变属性——知道哪些值是"活的"可配置。
5. **VECTOR 节点**：图标，通常导出为 SVG 更实用（用 `GET /images` 端点导出 SVG 格式）。
6. **层级**：`children[]` 是 DOM 树的直接映射，递归遍历即可还原文档结构。
