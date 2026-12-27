/** 后端 `read_excalidraw_document` 返回的受控静态场景类型（camelCase）。 */

export interface ExcalidrawElement {
  id?: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  text: string | null;
  fontSize: number | null;
  points: [number, number][];
  containerId?: string | null;
  textAlign?: string | null;
  verticalAlign?: string | null;
  strokeWidth?: number | null;
  roughness?: number | null;
  seed?: number | null;
  opacity?: number | null;
  rounded?: boolean;
  strokeStyle?: string | null;
  arrowheadStart?: string | null;
  arrowheadEnd?: string | null;
  fillStyle?: string | null;
  fontFamily?: string | null;
  imageId?: string | null;
  pressures?: number[] | null;
  isDeleted?: boolean;
}

export interface ExcalidrawFile {
  id: string;
  mimeType: string;
  dataURL: string;
}

export interface ExcalidrawDiagnostic {
  kind: string;
  elementId?: string | null;
  detail: string;
}

export interface ExcalidrawScene {
  elements: ExcalidrawElement[];
  files?: ExcalidrawFile[];
  diagnostics?: ExcalidrawDiagnostic[];
}
