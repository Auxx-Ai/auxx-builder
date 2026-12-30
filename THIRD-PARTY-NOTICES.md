# Third-party notices

This file lists third-party works that are bundled with the app and whose licenses ask for a notice. It covers the text font families, the fonts of typed PDF signatures and the PDFium drawing reader; it is not a list of every dependency (see `package.json` and each package's own license in `node_modules`).

## Text font families

The text font families of labels, text notes and PDF rich text (`src/geometry/text-fonts.ts`, text-fonts.md FNT1 and FNT2) are drawn on screen and embedded in exported PDFs. The `@fontsource` files (Latin subset, weights 400 and 700, upright and italic, WOFF) are shipped unchanged; the full license text is in each package's `LICENSE` file. Files under `src/geometry/text-metrics/` are made by `scripts/prepare-font-metrics.mjs` and are internal to the app, not offered as standalone fonts.

| Font | Copyright | License | Package or files | Source |
| --- | --- | --- | --- | --- |
| Arimo | Copyright 2020 The Arimo Project Authors (https://github.com/googlefonts/arimo) | SIL Open Font License 1.1 | `@fontsource/arimo` 5.3.0 | https://github.com/google/fonts |
| Arimo Narrow | A modified version of Arimo (above): every glyph, advance width and kerning value scaled to 82 % width, renamed. Copyright 2020 The Arimo Project Authors (https://github.com/googlefonts/arimo) | SIL Open Font License 1.1 | `src/geometry/text-metrics/arimo-narrow-*.woff`, made from `@fontsource/arimo` 5.3.0 | https://github.com/google/fonts |
| Tinos | Copyright 2026 The Tinos Project Authors (https://github.com/googlefonts/tinos) | SIL Open Font License 1.1 | `@fontsource/tinos` 5.3.0 | https://github.com/google/fonts |
| Cousine | Copyright 2026 The Cousine Project Authors (https://github.com/googlefonts/cousine) | SIL Open Font License 1.1 | `@fontsource/cousine` 5.3.0 | https://github.com/google/fonts |
| Carlito | Copyright 2013 The Carlito Project Authors (https://github.com/googlefonts/carlito), with Reserved Font Name "Carlito". | SIL Open Font License 1.1 | `@fontsource/carlito` 5.3.0 | https://github.com/google/fonts |
| Caladea | Copyright 2012 The Caladea Project Authors (https://github.com/huertatipografica/Caladea) | SIL Open Font License 1.1 | `@fontsource/caladea` 5.3.0 | https://github.com/google/fonts |
| Gelasio | Copyright 2022 The Gelasio Project Authors (https://github.com/SorkinType/Gelasio) | SIL Open Font License 1.1 | `@fontsource/gelasio` 5.3.0 | https://github.com/google/fonts |
| osifont | Created by Zefram Cochrane (https://github.com/hikikomori82/osifont), per the font's copyright record | Regular: GNU LGPL 3 with the GPL font exception; italic: GNU GPL 3 with the GPL font exception | `src/geometry/text-metrics/osifont-{regular,italic}.woff`, Latin subsets of `asset-sources/fonts/osifont/` | https://github.com/hikikomori82/osifont, commit `2e9aa86a8a09b044e08c00f5a4a2505dc3ca9f6e` |

- SIL Open Font License 1.1: https://openfontlicense.org
- osifont: the subsets are made from the unchanged source files in `asset-sources/fonts/osifont/` (its README names each file's license), which are the corresponding source, as is the upstream commit above. The GPL font exception: a document that embeds the font, such as an exported PDF, is not by that fact covered by the GPL or LGPL. GNU GPL 3: https://www.gnu.org/licenses/gpl-3.0.html; GNU LGPL 3: https://www.gnu.org/licenses/lgpl-3.0.html.

## Fonts for typed signatures

The PDF editor's Signatures dialog turns typed text into outlines with these handwriting fonts (`src/pdf/signatures/make/fonts.ts`). The font files are shipped unchanged from the `@fontsource` packages (Latin subset, weight 400, WOFF); the full license text is in each package's `LICENSE` file.

| Font | Copyright | License | Package | Source |
| --- | --- | --- | --- | --- |
| Dancing Script | Copyright 2016 The Dancing Script Project Authors (https://github.com/googlefonts/DancingScript), with Reserved Font Name 'Dancing Script'. | SIL Open Font License 1.1 | `@fontsource/dancing-script` 5.3.0 | https://github.com/google/fonts |
| Sacramento | Copyright (c) 2012 by Brian J. Bonislawsky DBA Astigmatic (AOETI) (astigma@astigmatic.com), with Reserved Font Name 'Sacramento' | SIL Open Font License 1.1 | `@fontsource/sacramento` 5.3.0 | https://github.com/google/fonts |
| Caveat | Copyright 2014 The Caveat Project Authors (https://github.com/googlefonts/caveat) | SIL Open Font License 1.1 | `@fontsource/caveat` 5.3.0 | https://github.com/google/fonts |
| Homemade Apple | Copyright (c) 2010 by Font Diner, Inc. All rights reserved. | Apache License 2.0 | `@fontsource/homemade-apple` 5.3.0 | https://github.com/google/fonts |

- SIL Open Font License 1.1: https://openfontlicense.org
- Apache License 2.0: http://www.apache.org/licenses/LICENSE-2.0

## PDFium drawing reader

The PDF app's drawing reader (`src/integrations/pdf/pdfium`, behind `FEATURE_FLAGS.pdfiumReader`; [plan](docs/plans/editor/pdf-pdfium-reader.md)) ships PDFium compiled to WebAssembly by the `@embedpdf/pdfium` package (2.15.1) as a build asset (`pdfium-*.wasm` and its JavaScript glue), fetched only when the flag is on. The WebAssembly file is one static build of PDFium with the libraries below compiled in; the package's own texts are `node_modules/@embedpdf/pdfium/LICENSE` and `LICENSE.pdfium`.

The build is the package's `v2` branch (`packages/pdfium` of https://github.com/embedpdf/embed-pdf-viewer, release commit `eb14d5ae4`): PDFium from the fork https://github.com/embedpdf/pdfium at `73a041a5c`, built with `pdf_use_skia=false pdf_enable_xfa=false pdf_enable_v8=false pdf_is_complete_lib=true` (`scripts/build.sh`) and linked by Emscripten 3.1.70 (`Dockerfile`, `build/compile.esm.sh`). Without XFA and V8, the TIFF, BMP and GIF decoders, V8, Skia and HarfBuzz are not built. Versions are those of the fork's `DEPS` and `third_party/*/README.pdfium`.

| Work | Version | Copyright | License | In the build |
| --- | --- | --- | --- | --- |
| PDFium (with its built-in fonts and Adobe CMaps) | fork `73a041a5c` | Copyright 2014 The PDFium Authors | BSD 3-Clause; parts under the Apache License 2.0 (`LICENSE.pdfium`) | confirmed |
| `@embedpdf/pdfium` (the WebAssembly build and its JavaScript wrapper) | 2.15.1 | Copyright (c) 2024 CloudPDF, Ji Chang | MIT | confirmed |
| FreeType | 2.14.1 (`VER-2-14-1-38`) | Copyright 1996-2025 David Turner, Robert Wilhelm, and Werner Lemberg | FreeType License (FTL) | confirmed |
| libjpeg-turbo (libjpeg API) | Chromium `6bb85251` | Copyright (C) 1991-2020 Thomas G. Lane, Guido Vollbeding; Copyright (C) 2009-2024 D. R. Commander | IJG License; Modified BSD 3-Clause | confirmed (DCT tables in the binary, `fpdfsdk` and `core/fxcodec` link it) |
| OpenJPEG | 2.5.4 | Copyright (c) 2002-2014 Universite catholique de Louvain (UCL), Belgium, and the others named in its license | BSD 2-Clause | confirmed |
| Little CMS (lcms2) | 2.15 | Copyright (c) 2023 Marti Maria Saguer | MIT | confirmed |
| libpng | 1.6.43 | Copyright (c) 1995-2024 The PNG Reference Library Authors | PNG Reference Library License version 2 | confirmed |
| zlib | 1.3.1 | Copyright (C) 1995-2024 Jean-loup Gailly and Mark Adler | zlib License | confirmed (Chromium's copy or Emscripten's port: inferred) |
| Anti-Grain Geometry (AGG) | 2.3, modified by PDFium | Copyright (C) 2002-2005 Maxim Shemanarev | AGG 2.3 license (permissive, MIT-style) | confirmed (`fx_agg`, PDFium's only rasterizer without Skia) |
| ICU (character properties) | Chromium `a86a32e6` | Copyright © 2016-2025 Unicode, Inc. | Unicode License v3 | inferred (`core/fxcrt` calls `u_isalpha` and the like) |
| Abseil | Chromium `675d3d37` | Copyright 2017 The Abseil Authors | Apache License 2.0 | inferred (`absl::flat_hash_set`, `absl::InlinedVector` in PDFium) |
| fast_float | 7.0.0 | Copyright (c) 2021 The fast_float authors | MIT (offered also under Apache 2.0 and BSL 1.0) | inferred (header-only, used by `core/fxcrt`) |
| Emscripten runtime and system libraries (the JavaScript glue, musl libc, LLVM libc++, libc++abi and compiler-rt, dlmalloc) | 3.1.70 | Copyright 2010 The Emscripten Authors; the musl and LLVM authors | MIT; MIT (musl); Apache 2.0 with LLVM Exceptions; public domain (dlmalloc) | inferred (linked by `em++`) |

"Confirmed" means seen in `pdfium.wasm` itself (library strings, version strings or tables) as well as in the build configuration; "inferred" means required by the build configuration and PDFium's source at that commit but not visible in the binary.

### Notices

- **FreeType:** Portions of this software are copyright © 2025 The FreeType Project (https://freetype.org). All rights reserved. (FTL text: https://gitlab.freedesktop.org/freetype/freetype/-/blob/master/docs/FTL.TXT)
- **libjpeg-turbo:** This software is based in part on the work of the Independent JPEG Group. (Licenses: https://github.com/libjpeg-turbo/libjpeg-turbo/blob/main/LICENSE.md)
- **Apache License 2.0** (parts of PDFium, Abseil): https://www.apache.org/licenses/LICENSE-2.0
- **Unicode License v3** (ICU): https://www.unicode.org/license.txt

**PDFium**

Copyright 2014 The PDFium Authors

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

- Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
- Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
- Neither the name of Google Inc. nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

**libjpeg-turbo (Modified BSD License)**

Copyright (C)2009-2024 D. R. Commander. All Rights Reserved. Copyright (C)2015 Viktor Szathmáry. All Rights Reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. Neither the name of the libjpeg-turbo Project nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS", AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDERS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

**OpenJPEG**

Copyright (c) 2002-2014, Universite catholique de Louvain (UCL), Belgium; Copyright (c) 2002-2014, Professor Benoit Macq; Copyright (c) 2003-2014, Antonin Descampe; Copyright (c) 2003-2009, Francois-Olivier Devaux; Copyright (c) 2005, Herve Drolon, FreeImage Team; Copyright (c) 2002-2003, Yannick Verschueren; Copyright (c) 2001-2003, David Janssens; Copyright (c) 2011-2012, Centre National d'Etudes Spatiales (CNES), France; Copyright (c) 2012, CS Systemes d'Information, France. All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: 1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. 2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS `AS IS' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

**MIT License** (`@embedpdf/pdfium`: Copyright (c) 2024 CloudPDF, Ji Chang; Little CMS: Copyright (c) 2023 Marti Maria Saguer; fast_float: Copyright (c) 2021 The fast_float authors; Emscripten: Copyright 2010 The Emscripten Authors; musl libc: Copyright © 2005-2020 Rich Felker, et al.)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

**libpng (PNG Reference Library License version 2)**

Copyright (c) 1995-2024 The PNG Reference Library Authors. Copyright (c) 2018-2024 Cosmin Truta. Copyright (c) 2000-2002, 2004, 2006-2018 Glenn Randers-Pehrson. Copyright (c) 1996-1997 Andreas Dilger. Copyright (c) 1995-1996 Guy Eric Schalnat, Group 42, Inc.

The software is supplied "as is", without warranty of any kind, express or implied, including, without limitation, the warranties of merchantability, fitness for a particular purpose, title, and non-infringement. In no event shall the Copyright owners, or anyone distributing the software, be liable for any damages or other liability, whether in contract, tort or otherwise, arising from, out of, or in connection with the software, or the use or other dealings in the software, even if advised of the possibility of such damage.

Permission is hereby granted to use, copy, modify, and distribute this software, or portions hereof, for any purpose, without fee, subject to the following restrictions: 1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software. If you use this software in a product, an acknowledgment in the product documentation would be appreciated, but is not required. 2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software. 3. This Copyright notice may not be removed or altered from any source or altered source distribution.

**zlib**

Copyright (C) 1995-2024 Jean-loup Gailly and Mark Adler

This software is provided 'as-is', without any express or implied warranty. In no event will the authors be held liable for any damages arising from the use of this software. Permission is granted to anyone to use this software for any purpose, including commercial applications, and to alter it and redistribute it freely, subject to the following restrictions: 1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software. If you use this software in a product, an acknowledgment in the product documentation would be appreciated but is not required. 2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software. 3. This notice may not be removed or altered from any source distribution.

**Anti-Grain Geometry 2.3**

Copyright (C) 2002-2005 Maxim Shemanarev (McSeem)

Permission to copy, use, modify, sell and distribute this software is granted provided this copyright notice appears in all copies. This software is provided "as is" without express or implied warranty, and with no claim as to its suitability for any purpose.

**ICU (Unicode License v3)**

Copyright © 2016-2025 Unicode, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of data files and any associated documentation (the "Data Files") or software and any associated documentation (the "Software") to deal in the Data Files or Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, and/or sell copies of the Data Files or Software, and to permit persons to whom the Data Files or Software are furnished to do so, provided that either (a) this copyright and permission notice appear with all copies of the Data Files or Software, or (b) this copyright and permission notice appear in associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF THIRD PARTY RIGHTS. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES, OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall not be used in advertising or otherwise to promote the sale, use or other dealings in these Data Files or Software without prior written authorization of the copyright holder.

## Text recognition (OCR)

Scanned pages are read on the device with these works, shipped unchanged:

| Work | Version | Files | Copyright | License |
| --- | --- | --- | --- | --- |
| ONNX Runtime Web | 1.31.1 | `public/vendor/ort/` | Copyright (c) Microsoft Corporation | MIT |
| PaddleOCR PP-OCRv4 text detection model, in ONNX form by [RapidOCR](https://github.com/RapidAI/RapidOCR) | v4 | `public/models/ocr/ppocr_v4_det.onnx` | Copyright (c) PaddlePaddle Authors | Apache License 2.0 |
| PaddleOCR [en_PP-OCRv5_mobile_rec](https://huggingface.co/PaddlePaddle/en_PP-OCRv5_mobile_rec_onnx) text recognition model and its character list | v5 | `public/models/ocr/ppocr_v5_*` | Copyright (c) PaddlePaddle Authors | Apache License 2.0 |

- MIT License: https://github.com/microsoft/onnxruntime/blob/main/LICENSE
- Apache License 2.0: https://www.apache.org/licenses/LICENSE-2.0
