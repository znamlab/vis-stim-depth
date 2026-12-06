using Bonsai;
using System;
using System.ComponentModel;
using System.Linq;
using System.Reactive.Linq;

public class FirmwareVersionInfo
{
    public DateTimeOffset Timestamp { get; set; }
    public string FirmwareName { get; set; }
    public string FirmwareVersion { get; set; }
    public string RawLine { get; set; }
}

[Combinator]
[Description("Parses a firmware version line ('FW <name> <version>') received from a mousevr microcontroller.")]
[WorkflowElementCategory(ElementCategory.Transform)]
public class ParseFirmwareVersion
{
    public IObservable<FirmwareVersionInfo> Process(IObservable<string> source)
    {
        return source.Select(line =>
        {
            string trimmed = (line ?? string.Empty).Trim();
            string[] parts = trimmed.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            return new FirmwareVersionInfo
            {
                Timestamp = DateTimeOffset.Now,
                FirmwareName = parts.Length > 1 ? parts[1] : string.Empty,
                FirmwareVersion = parts.Length > 2 ? parts[2] : string.Empty,
                RawLine = trimmed
            };
        });
    }
}
