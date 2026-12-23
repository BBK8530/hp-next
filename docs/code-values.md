# 条码 / 二维码码型与可用数据值

> 本文记录设计器「条码类型」「二维码类型」下拉里的**每一种码型**，以及**该码型能编码的数据值**——即字段值 / 测试数据该填什么。数据来源：参照设计器档位表 + bwip-js 4.11.4 `symbolList` 官方样例（每项 `text` 都是能成功编码的真实值）。

## 怎么用这张表

- **档位值（value）**：模板 JSON 里 `barcodeType` / `qrcodeType` 存的值，也是下拉选中后写回的值。
- **可用值样例**：bwip-js 给出的合法输入示例。照着这个格式填 `field` 绑定的数据或 `testData` 就能出图。
- **说明**：`2D` 表示该码型是矩阵码（按正方形渲染）；`eclevel` 表示支持二维码容错率属性；其余为编码要点。
- 留空（不填该属性）= 默认码制：条码回落 `code128`，二维码回落 `qrcode`。
- 数据格式不对（位数、字符集、校验位不符）时 bwip 会报错，本工程降级显示「此格式不支持该文本」文本——不是码型选错，是值不合格式。
- 标 ⚠ 的码型（Royal Mail Mailmark、MaxiCode、rMQR）需要 bwip 额外参数（`type` / `mode` / `version`），本工程当前未暴露，选中会失败——记录在此仅供识别，不建议实际使用。

---

## 一、条码类型（barcodeType）

共 83 档（含默认项）+ 10 个分组。

### 商品条码

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| EAN-13 | `ean13` | `9520123456788` | 数字码（样例 13 位，可有分组空格） |
| EAN-8 | `ean8` | `95200002` | 数字码（样例 8 位，可有分组空格） |
| UPC-A | `upca` | `012345000058` | 数字码（样例 12 位，可有分组空格） |
| UPC-E | `upce` | `01234558` | 数字码（样例 8 位，可有分组空格） |
| ISBN | `isbn` | `978-1-56581-231-4 90000` | 编号带连字符，末尾可能有附加位 |
| ISMN | `ismn` | `979-0-2605-3211-3` | 编号带连字符，末尾可能有附加位 |
| ISSN | `issn` | `0311-175X 00 17` | 编号带连字符，末尾可能有附加位 |

### 条形码

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| Code 39 | `code39` | `THIS IS CODE 39` | 文本 |
| Code 39 Extended | `code39ext` | `Code39 Ext!` | 文本 |
| Code 93 | `code93` | `THIS IS CODE 93` | 文本 |
| Code 93 Extended | `code93ext` | `Code93 Ext!` | 文本 |
| Code 128 | `code128` | `Count01234567!` | 字母数字（含符号） |
| Interleaved 2 of 5 (ITF) | `interleaved2of5` | `2401234567` | 数字码（样例 10 位，可有分组空格） |

### 物流

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| EAN-14 | `ean14` | `(01) 0 952 8765 43210 8` | GS1 AI 形式，如 `(01)…` |
| GS1-128 | `gs1-128` | `(01)09521234543213(3103)000123` | GS1 AI 形式，如 `(01)…` |
| ITF-14 | `itf14` | `0 952 1234 54321 3` | 数字码（样例 14 位，可有分组空格） |
| SSCC-18 | `sscc18` | `(00) 0 9528765 432101234 6` | GS1 AI 形式，如 `(01)…` |

### GS1 DataBar

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| 扩展式 GS1 DataBar | `databarexpanded` | `(01)09521234543213(3103)000123` | GS1 AI 形式，如 `(01)…` |
| 层排扩展式 GS1 DataBar | `databarexpandedstacked` | `(01)09521234543213(3103)000123` | GS1 AI 形式，如 `(01)…` |
| 限定式 GS1 DataBar | `databarlimited` | `(01)09521234543213` | GS1 AI 形式，如 `(01)…` |
| 全向式 GS1 DataBar | `databaromni` | `(01)09521234543213` | GS1 AI 形式，如 `(01)…` |
| 层排式 GS1 DataBar | `databarstacked` | `(01)09521234543213` | GS1 AI 形式，如 `(01)…` |
| 全向层排式 GS1 DataBar | `databarstackedomni` | `(01)24012345678905` | GS1 AI 形式，如 `(01)…` |
| 截短式 GS1 DataBar | `databartruncated` | `(01)09521234543213` | GS1 AI 形式，如 `(01)…` |
| GS1 北美优惠券码 | `gs1northamericancoupon` | `(8110)106141416543213500110000310123196000` | GS1 AI 形式，如 `(01)…` |

### 邮政和快递编码

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| AusPost 4 State Customer Code | `auspost` | `5956439111ABA 9` | 文本 |
| Deutsche Post Identcode | `identcode` | `563102430313` | 数字码（样例 12 位，可有分组空格） |
| Deutsche Post Leitcode | `leitcode` | `21348075016401` | 数字码（样例 14 位，可有分组空格） |
| Japan Post 4 State Customer Code | `japanpost` | `6540123789-A-K-Z` | 文本 |
| Royal TNT Post | `kix` | `1231FZ13XHS` | 字母数字（含符号） |
| Royal Mail 4 State Customer Code | `royalmail` | `LE28HS9Z` | 字母数字（含符号） |
| Royal Mail Mailmark | `mailmark` | 需额外参数 | ⚠ 本工程未暴露该参数，选此码型会失败（需 `type` 参数） |
| MaxiCode | `maxicode` | 需额外参数 | ⚠ 本工程未暴露该参数，选此码型会失败（需 `mode=2` + `parse`） |
| USPS FIM symbols | `symbol` | `fima` | 字母数字（含符号） |
| USPS Intelligent Mail | `onecode` | `0123456709498765432101234567891` | 数字码（样例 31 位，可有分组空格） |
| USPS PLANET | `planet` | `01234567890` | 数字码（样例 11 位，可有分组空格） |
| USPS POSTNET | `postnet` | `01234` | 数字码（样例 5 位，可有分组空格） |

### 医疗产品编码

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| Italian Pharmacode | `code32` | `01234567` | 数字码（样例 8 位，可有分组空格） |
| Pharmaceutical Binary Code | `pharmacode` | `117480` | 数字码（样例 6 位，可有分组空格） |
| Pharmazentralnummer (PZN) | `pzn` | `123456` | 数字码（样例 6 位，可有分组空格） |
| Two-track Pharmacode | `pharmacode2` | `117480` | 数字码（样例 6 位，可有分组空格） |
| HIBC Aztec Code | `hibcazteccode` | `A999BJC5D6E71` | 字母数字（含符号） |
| HIBC Codablock F | `hibccodablockf` | `A999BJC5D6E71` | 字母数字（含符号） |
| HIBC Code 128 | `hibccode128` | `A999BJC5D6E71` | 字母数字（含符号） |
| HIBC Code 39 | `hibccode39` | `A999BJC5D6E71` | 字母数字（含符号） |

### 不常用编码

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| Code 11 | `code11` | `0123456789` | 数字码（样例 10 位，可有分组空格） |
| Code 16K | `code16k` | `Abcd-1234567890-wxyZ` | 文本 |
| Code 2 of 5 | `code2of5` | `01234567` | 数字码（样例 8 位，可有分组空格） |
| Code 49 | `code49` | `MULTIPLE ROWS IN CODE 49` | 文本 |
| Code One | `codeone` | `Code One` | 文本 |
| Codabar | `rationalizedCodabar` | `A0123456789B` | 字母数字（含符号） |
| Codablock F | `codablockf` | `CODABLOCK F 34567890123456789010040digit` | 文本 |
| BC412 | `bc412` | `BC412SEMI` | 字母数字（含符号） |
| COOP 2 of 5 | `coop2of5` | `01234567` | 数字码（样例 8 位，可有分组空格） |
| Channel Code | `channelcode` | `3493` | 数字码（样例 4 位，可有分组空格） |
| Datalogic 2 of 5 | `datalogic2of5` | `01234567` | 数字码（样例 8 位，可有分组空格） |
| DotCode | `dotcode` | `This is DotCode` | 文本 |
| IATA 2 of 5 | `iata2of5` | `01234567` | 数字码（样例 8 位，可有分组空格） |
| MSI Plessey | `msi` | `0123456789` | 数字码（样例 10 位，可有分组空格） |
| Matrix 2 of 5 | `matrix2of5` | `01234567` | 数字码（样例 8 位，可有分组空格） |
| Plessey UK | `plessey` | `01234ABCD` | 字母数字（含符号） |
| PosiCode | `posicode` | `ABC123` | 字母数字（含符号） |
| Telepen | `telepen` | `ABCDEF` | 字母数字（含符号） |
| Telepen Numeric | `telepennumeric` | `01234567` | 数字码（样例 8 位，可有分组空格） |

### GS1 复合编码

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| 复合 EAN-13 | `ean13composite` | `9520123456788|(99)1234-abcd` | 主码值 + `|` + 复合分量 |
| 复合 EAN-8 | `ean8composite` | `95200002|(21)A12345678` | 主码值 + `|` + 复合分量 |
| 复合 UPC-A | `upcacomposite` | `012345000058|(99)1234-abcd` | 主码值 + `|` + 复合分量 |
| 复合 UPC-E | `upcecomposite` | `01234558|(15)021231` | 主码值 + `|` + 复合分量 |
| 层排扩展式复合 GS1 DataBar | `databarexpandedstackedcomposite` | `(01)09521234543213(10)ABCDEF|(21)12345678` | 主码值 + `|` + 复合分量 |
| 扩展式复合 GS1 DataBar | `databarexpandedcomposite` | `(01)09521234543213(3103)001234|(91)1A2B3C4D5E` | 主码值 + `|` + 复合分量 |
| 限定式复合 GS1 DataBar | `databarlimitedcomposite` | `(01)09521234543213|(21)abcdefghijklmnopqrst` | 主码值 + `|` + 复合分量 |
| 全向式复合 GS1 DataBar | `databaromnicomposite` | `(01)09521234543213|(11)990102` | 主码值 + `|` + 复合分量 |
| 层排式复合 GS1 DataBar | `databarstackedcomposite` | `(01)09521234543213|(17)010200` | 主码值 + `|` + 复合分量 |
| 全向层排式复合 GS1 DataBar | `databarstackedomnicomposite` | `(01)03612345678904|(11)990102` | 主码值 + `|` + 复合分量 |
| 截短式复合 GS1 DataBar | `databartruncatedcomposite` | `(01)09521234543213|(11)990102` | 主码值 + `|` + 复合分量 |
| 复合 GS1-128 | `gs1-128composite` | `(00)095287654321012346|(02)09521234543213(37)24(10)1234567ABCDEFG` | 主码值 + `|` + 复合分量 |

### 附加组件

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| EAN-2 (2 位附加码) | `ean2` | `05` | 数字码（样例 2 位，可有分组空格） |
| EAN-5 (5 位附加码) | `ean5` | `90200` | 数字码（样例 5 位，可有分组空格） |
| GS1 复合 2D 组件 | `gs1-cc` | `(01)09521234543213(3103)000123` | GS1 AI 形式，如 `(01)…` |

### 实验编码

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| Raw | `raw` | `331132131313411122131311333213114131131221323` | 数字码（样例 45 位，可有分组空格） |
| Custom 4 state symbology | `daft` | `FATDAFTDAD` | 字母数字（含符号） |
| Flattermarken | `flattermarken` | `11099` | 数字码（样例 5 位，可有分组空格） |

---

## 二、二维码类型（qrcodeType）

共 19 档（含默认项），参照设计为扁平列表（无分组）。二维码元素始终按正方形渲染。

| 面板显示名 | 档位值（value） | 可用值样例 | 说明 |
| --- | --- | --- | --- |
| 默认(qrcode) | `` | `http://goo.gl/0bis` | 回落 QR Code；支持 eclevel |
| QR Code | `qrcode` | `http://goo.gl/0bis` | 支持 eclevel；文本 / 网址 |
| Micro QR Code | `microqrcode` | `1234` | 支持 eclevel；数字码（样例 4 位，可有分组空格） |
| Swiss QR Code | `swissqrcode` | `SPC^CR^LF0200^CR^LF1^CR^LFCH5800791123000889012^CR^LFS^CR^LFRobert Schneider AG^CR^LFRue du Lac^CR^LF1268^CR^LF2501^CR^LFBiel^CR^LFCH^CR^LF^CR^LF^CR^LF^CR^LF^CR^LF^CR^LF^CR^LF^CR^LF199.95^CR^LFCHF^CR^LFK^CR^LFPia-Maria Rutschmann-Schnyder^CR^LFGrosse Marktgasse 28^CR^LF9400 Rorschach^CR^LF^CR^LF^CR^LFCH^CR^LFSCOR^CR^LFRF18539007547034^CR^LF^CR^LFEPD` | 支持 eclevel；文本 |
| Rectangular Micro QR Code | `rectangularmicroqrcode` | 需额外参数 | 支持 eclevel；⚠ 需 `version` 参数，本工程未暴露，选此码型会失败 |
| Aztec Code | `azteccode` | `This is Aztec Code` | 不支持 eclevel（传了会渲染失败，本工程已自动跳过）；文本 |
| Aztec Runes | `aztecrune` | `1` | 不支持 eclevel（传了会渲染失败，本工程已自动跳过）；数字码（样例 1 位，可有分组空格） |
| Compact Aztec Code | `azteccodecompact` | `1234` | 不支持 eclevel（传了会渲染失败，本工程已自动跳过）；数字码（样例 4 位，可有分组空格） |
| Data Matrix | `datamatrix` | `This is Data Matrix!` | 支持 eclevel；文本 |
| Data Matrix Rectangular | `datamatrixrectangular` | `1234` | 支持 eclevel；数字码（样例 4 位，可有分组空格） |
| 汉信码 | `hanxin` | `This is Han Xin` | 不支持 eclevel（传了会渲染失败，本工程已自动跳过）；文本 |
| GS1 Data Matrix | `gs1datamatrix` | `(01)09521234543213(17)120508(10)ABCD1234(410)9501101020917` | 支持 eclevel；GS1 AI 形式，如 `(01)…` |
| GS1 Data Matrix Rectangular | `gs1datamatrixrectangular` | `(01)09521234543213(17)120508(10)ABCD1234(410)9501101020917` | 支持 eclevel；GS1 AI 形式，如 `(01)…` |
| GS1 QR Code | `gs1qrcode` | `(01)09521234543213(8200)http://www.abc.net(10)ABCD1234(410)9501101020917` | 支持 eclevel；GS1 AI 形式，如 `(01)…` |
| HIBC Data Matrix | `hibcdatamatrix` | `A999BJC5D6E71` | 支持 eclevel；字母数字（含符号） |
| HIBC Data Matrix Rectangular | `hibcdatamatrixrectangular` | `A999BJC5D6E71` | 支持 eclevel；字母数字（含符号） |
| HIBC MicroPDF417 | `hibcmicropdf417` | `A999BJC5D6E71` | 支持 eclevel；字母数字（含符号） |
| HIBC PDF417 | `hibcpdf417` | `A999BJC5D6E71` | 不支持 eclevel（传了会渲染失败，本工程已自动跳过）；字母数字（含符号） |
| HIBC QR Code | `hibcqrcode` | `A999BJC5D6E71` | 支持 eclevel；字母数字（含符号） |

---

## 三、数据格式要点

### 通用规则

- 码值取 `field` 绑定的打印数据；无数据时取 `testData`，再无则取元素标题。三者都空 → 不出码图。
- **GS1 类**（GS1-128、GS1 DataBar、各 GS1 复合码、GS1 Data Matrix / QR）：值要写成应用标识符形式，如 `(01)09521234543213(3103)000123`。
- **复合码**（xxx composite）：主码值 + `|` + 复合分量，如 `9520123456788|(99)1234-abcd`。
- **EAN / UPC / ITF / SSCC 等商品与物流码**：位数固定且带校验位，照样例位数填（如 EAN-13 为 13 位数字）。
- **rMQR / MaxiCode / Mailmark**：bwip 要求额外参数（`version=R17x139` / `mode=2 parse` / `type=29`），本工程 codeSvg 未暴露这些参数，实测无法出图，选中会降级为「此格式不支持该文本」。如确实要用，需先扩展 codeSvg 的参数透传。
- 字母数字类（Code 39/93/128、Codabar、Data Matrix、QR 等）最宽松，文本 / 网址一般都能编。

### 容错率（qrCodeLevel）适用范围

二维码容错率只对这些码型生效：QR 全系、Data Matrix 全系、GS1 Data Matrix / QR、HIBC Data Matrix / MicroPDF417 / QR。Aztec 全系、Han Xin、PDF417、HIBC PDF417 **不接受** eclevel，本工程会自动跳过该参数，不会导致渲染失败。

### 兼容别名（旧模板 / JsBarcode 风格）

这些值不在下拉里，但老模板可能存着，渲染层仍接受并映射到标准 bcid：

| 旧值 | 映射为 | 旧值 | 映射为 |
| --- | --- | --- | --- |
| `code128a` / `code128b` / `code128c` | `code128` | `upc` | `upca` |
| `itf` | `interleaved2of5` | `codabar` | `rationalizedCodabar` |
| `msi10` / `msi11` / `msi1010` / `msi1110` | `msi` | `pdf417` | `pdf417` |

> 维护提示：档位清单在 `packages/elements/src/code-elements.ts`（`BARCODE_TYPE_OPTIONS/GROUPS`、`QRCODE_TYPE_OPTIONS`），样例值由 bwip-js `symbolList` 生成，映射与 2D / eclevel 判定在 `packages/elements/src/codes.ts`。新增码型时先确认 bwip 是否支持、值格式样例、是否 2D、是否接受 eclevel，再改下拉与映射。
