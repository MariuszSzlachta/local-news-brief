import { appLocale } from "@/i18n/locale.config";
import { messages } from "@/i18n/messages";
import { briefSizeCatalog } from "@/backend/reading-preferences/composition/brief-size/brief-size.composition";
import { SizePreview } from "@/features/reading-preferences/ui/size-preview/size-preview.view";

const BriefSizePage = (): React.JSX.Element => {
  const { sentences, ...copy } = messages[appLocale].briefSizePreview;
  return <SizePreview catalog={briefSizeCatalog} copy={copy} sentences={Object.values(sentences)} />;
};

export default BriefSizePage;
