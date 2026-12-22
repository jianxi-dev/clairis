import JSZip from "jszip";

/**
 * 合成跨片编号 docx 夹具（viewer-stream-open #3089）。
 *
 * 生成两片独立小 docx：
 * - 片 0：带编号的标题（numId=2）+ 一级编号列表 1..12 + 大段填充文本（把整份文档撑到 >3MB）；
 * - 片 1：带编号的标题（续）+ 一级编号列表 13..20 + 末项下的二级编号（20.1）。
 *
 * 两片共用同一 numbering.xml（numId=1 多级 "%1." / "%1.%2"；numId=2 标题 "%1"），
 * 且默认**不**把 header1.xml / footer1.xml 写入片 zip——模拟 Rust
 * `build_docx_stream_slice` 的真实切片（整份 document.xml.rels 复用但页眉页脚部件不复制）。
 */
export interface CrossSliceNumberingSlices {
  slice0Base64: string;
  slice1Base64: string;
  manifest: Array<{
    index: number;
    blockCount: number;
    blockIndexStart: number;
  }>;
  totalBytes: number;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

// 与 Rust build_docx_stream_slice 一致：整份 document.xml.rels 复用（含页眉页脚引用）。
const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
</Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
</w:styles>`;

// numId=1：多级列表（%1. / %1.%2）；numId=2：标题编号（%1）。
const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="0">
<w:multiLevelType w:val="multilevel"/>
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
</w:abstractNum>
<w:abstractNum w:abstractNumId="1">
<w:multiLevelType w:val="singleLevel"/>
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

const SETTINGS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`;

const HEADER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Cross-Slice Header</w:t></w:r></w:p></w:hdr>`;
const FOOTER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Cross-Slice Footer</w:t></w:r></w:p></w:ftr>`;

// 片尾附文档最终 sectPr（含页眉页脚引用；与 Rust extract_final_sect_pr 行为一致）。
const SECT_PR = `<w:sectPr><w:headerReference w:type="default" r:id="rId4"/><w:footerReference w:type="default" r:id="rId5"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>`;

const DOC_OPEN = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`;

function numItem(text: string, level = 0): string {
  return `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function numberedHeading(text: string): string {
  return `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function docXml(blocks: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n${DOC_OPEN}<w:body>${blocks.join("")}${SECT_PR}</w:body></w:document>`;
}

async function zipBase64(
  files: Record<string, string>,
  storeEntries: string[],
): Promise<{ base64: string; bytes: number }> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) {
    zip.file(
      name,
      content,
      storeEntries.includes(name) ? { compression: "STORE" } : undefined,
    );
  }
  const uint8 = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 1 },
  });
  return { base64: Buffer.from(uint8).toString("base64"), bytes: uint8.length };
}

export async function buildCrossSliceNumberingSlices(opts?: {
  /** 片 0 填充文本长度（把整份文档撑到 >3MB）。默认 3,300,000 字符。 */
  fillerChars?: number;
  /** 是否把 header1.xml / footer1.xml 写入片 zip（默认 false = 模拟真实 Rust 切片）。 */
  withHeaderFooterParts?: boolean;
}): Promise<CrossSliceNumberingSlices> {
  const fillerChars = opts?.fillerChars ?? 3_300_000;
  const withHF = opts?.withHeaderFooterParts ?? false;

  const slice0Blocks = [
    numberedHeading("Chapter One"),
    ...Array.from({ length: 12 }, (_, i) => numItem(`Item ${i + 1}`)),
    `<w:p><w:r><w:t xml:space="preserve">${"x".repeat(fillerChars)}</w:t></w:r></w:p>`,
  ];
  const slice1Blocks = [
    numberedHeading("Next Chapter"),
    ...Array.from({ length: 8 }, (_, i) => numItem(`Item ${i + 13}`)),
    numItem("Nested under 20", 1),
  ];

  const common: Record<string, string> = {
    "[Content_Types].xml": CONTENT_TYPES,
    "_rels/.rels": ROOT_RELS,
    "word/_rels/document.xml.rels": DOC_RELS,
    "word/styles.xml": STYLES,
    "word/numbering.xml": NUMBERING,
    "word/settings.xml": SETTINGS,
  };
  if (withHF) {
    common["word/header1.xml"] = HEADER;
    common["word/footer1.xml"] = FOOTER;
  }

  const s0 = await zipBase64(
    { ...common, "word/document.xml": docXml(slice0Blocks) },
    ["word/document.xml"],
  );
  const s1 = await zipBase64(
    { ...common, "word/document.xml": docXml(slice1Blocks) },
    [],
  );

  return {
    slice0Base64: s0.base64,
    slice1Base64: s1.base64,
    manifest: [
      { index: 0, blockCount: slice0Blocks.length, blockIndexStart: 0 },
      {
        index: 1,
        blockCount: slice1Blocks.length,
        blockIndexStart: slice0Blocks.length,
      },
    ],
    totalBytes: s0.bytes + s1.bytes,
  };
}
