using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using BepInEx;
using Newtonsoft.Json.Linq;
using Steamworks;
using UnityEngine;

namespace SeaPowerCommander.Development;

// Transient BepInEx plugin for the private publisher launch, never part of the mod.
[BepInPlugin("studio.heyu.seapower.dev.publisher", "Workshop publisher (development)", "1.0.0")]
public sealed class WorkshopPublisher : BaseUnityPlugin
{
    private const uint App = 1286220;
    private const ulong Item = 3848399147, Keel = 3835527459;
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private string run = "", content = "", mode = "", notes = "";
    private string? description;
    private string[]? tags;
    private bool finished, submitted, accepted;
    private double deadline = 100, nextRead;
    private Task? checkFiles;
    private CallResult<SteamUGCQueryCompleted_t>? queryResult;
    private CallResult<SubmitItemUpdateResult_t>? uploadResult;
    private UGCQueryHandle_t query = UGCQueryHandle_t.Invalid;
    private JObject? before;

    private void Awake()
    {
        var ticket = Environment.GetEnvironmentVariable("SPAI_PUBLISH_RUN");
        if (!Guid.TryParseExact(ticket, "N", out _) || !Environment.GetCommandLineArgs().Contains("--spai-publisher=" + ticket)) {
            enabled = false; return;
        }
        var game = Paths.GameRootPath;
        var root = Path.GetDirectoryName(game);
        if (root == null || !File.Exists(Path.Combine(root, "commander-development.json")) ||
            !File.Exists(Path.Combine(game, "Sea Power_Data/StreamingAssets/SeaPowerCommander/.commander-development"))) {
            enabled = false; return;
        }
        run = Path.Combine(root, "publishes", ticket);
        content = Path.Combine(run, "SeaPowerCommander");
        try {
            // A ticket authorizes at most one publisher process, including after a crash.
            using (new FileStream(Path.Combine(run, "claimed"), FileMode.CreateNew, FileAccess.Write)) { }
        } catch (IOException) { enabled = false; return; }
        try {
            var request = JObject.Parse(File.ReadAllText(Path.Combine(run, "request.json")));
            mode = (string?)request["mode"] ?? ""; notes = (string?)request["notes"] ?? "";
            description = (string?)request["description"];
            if (request["tags"] is JToken rawTags) {
                if (rawTags is not JArray requestedTags) throw new IOException("Invalid publisher tags.");
                tags = requestedTags.Select(t => ((string?)t ?? "").Trim()).ToArray();
                if (tags.Length == 0 || tags.Any(string.IsNullOrEmpty) || tags.Distinct(StringComparer.Ordinal).Count() != tags.Length)
                    throw new IOException("Invalid publisher tags.");
                Array.Sort(tags, StringComparer.Ordinal);
            }
            if ((mode != "dry-run" && mode != "submit") || (ulong?)request["item"] != Item ||
                (mode == "submit" && string.IsNullOrWhiteSpace(notes))) throw new IOException("Invalid publisher request.");
            var expected = (string?)request["sha256"];
            checkFiles = Task.Run(() => {
                if (File.Exists(Path.Combine(content, ".commander-development")) || !File.Exists(Path.Combine(content, "SeaPowerAi.PlayerBridge.dll")))
                    throw new IOException("Not a Commander release package.");
                if (Digest(content) != expected) throw new IOException("Release files changed after staging.");
                if (description != null && (string.IsNullOrWhiteSpace(description) || Encoding.UTF8.GetByteCount(description) >= 8000 ||
                    new FileInfo(Path.Combine(content, "preview.jpg")).Length is <= 0 or >= 1024 * 1024))
                    throw new IOException("Invalid listing description or preview image.");
            });
        } catch (Exception e) { Fail(e); }
    }

    private static string Hex(byte[] bytes) => BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
    private static string Digest(string directory)
    {
        var manifest = new StringBuilder();
        using var sha = SHA256.Create();
        foreach (var file in Directory.GetFiles(directory, "*", SearchOption.AllDirectories)
                     .Select(p => p.Substring(directory.Length + 1).Replace('\\', '/')).OrderBy(p => p, StringComparer.Ordinal)) {
            using var stream = File.OpenRead(Path.Combine(directory, file));
            manifest.Append(Hex(sha.ComputeHash(stream))).Append("  ").Append(file).Append('\n');
        }
        return Hex(sha.ComputeHash(Encoding.UTF8.GetBytes(manifest.ToString())));
    }

    private void Record(string filename, JObject row)
    {
        var path = Path.Combine(run, filename);
        using (var stream = new FileStream(path + ".tmp", FileMode.CreateNew, FileAccess.Write)) {
            var data = Encoding.UTF8.GetBytes(row.ToString());
            stream.Write(data, 0, data.Length); stream.Flush(true);
        }
        File.Move(path + ".tmp", path);
    }

    private void Finish(string status, string message)
    {
        if (finished) return;
        finished = true;
        try { Record("result.json", new JObject { ["status"] = status, ["message"] = message }); }
        finally { Application.Quit(); } // Only the process launched for this ticket.
    }
    private void Fail(Exception e) => Finish(accepted ? "accepted-unverified" : submitted ? "unknown" : "refused", e.Message);

    private void Update()
    {
        if (finished || checkFiles == null) return;
        try {
            if (clock.Elapsed.TotalSeconds > deadline) throw new TimeoutException("Timed out waiting for Steam.");
            if (!submitted && File.Exists(Path.Combine(run, "cancel"))) throw new IOException("Publisher cancelled.");
            if (!checkFiles.IsCompleted || !SteamManager.Initialized || !SteamUser.BLoggedOn()) return;
            checkFiles.GetAwaiter().GetResult();
            if (SteamUtils.GetAppID().m_AppId != App) throw new IOException("Wrong Steam app.");
            if ((!submitted || accepted) && query == UGCQueryHandle_t.Invalid && clock.Elapsed.TotalSeconds >= nextRead) ReadItem();
        } catch (Exception e) { Fail(e); }
    }

    private void ReadItem()
    {
        query = SteamUGC.CreateQueryUGCDetailsRequest(new[] { new PublishedFileId_t(Item) }, 1);
        if (query == UGCQueryHandle_t.Invalid || !SteamUGC.SetReturnChildren(query, true) ||
            !SteamUGC.SetReturnLongDescription(query, true) || !SteamUGC.SetAllowCachedResponse(query, 0))
            throw new IOException("Could not prepare Workshop item query.");
        queryResult ??= CallResult<SteamUGCQueryCompleted_t>.Create(OnRead);
        var call = SteamUGC.SendQueryUGCRequest(query);
        if (call == SteamAPICall_t.Invalid) throw new IOException("Steam refused the item query.");
        queryResult.Set(call);
    }

    private void OnRead(SteamUGCQueryCompleted_t response, bool ioFailure)
    {
        if (finished) return;
        try {
            if (ioFailure || response.m_handle != query || response.m_eResult != EResult.k_EResultOK || response.m_unNumResultsReturned != 1 ||
                !SteamUGC.GetQueryUGCResult(query, 0, out var item) || item.m_eResult != EResult.k_EResultOK)
                throw new IOException("Could not read the target Workshop item: " + response.m_eResult);
            if (item.m_nPublishedFileId.m_PublishedFileId != Item || item.m_nConsumerAppID.m_AppId != App || item.m_nCreatorAppID.m_AppId != App ||
                item.m_ulSteamIDOwner != SteamUser.GetSteamID().m_SteamID) throw new IOException("Workshop item, app or owner mismatch.");
            var children = new PublishedFileId_t[item.m_unNumChildren];
            if (children.Length != 0 && !SteamUGC.GetQueryUGCChildren(query, 0, children, item.m_unNumChildren))
                throw new IOException("Could not read the item's dependencies.");
            var ids = children.Select(child => child.m_PublishedFileId).OrderBy(id => id).ToArray();
            var listing = new JObject { ["item"] = Item, ["title"] = item.m_rgchTitle, ["description"] = item.m_rgchDescription,
                ["tags"] = new JArray(item.m_rgchTags.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries)
                    .Select(tag => tag.Trim()).Where(tag => tag.Length > 0).OrderBy(tag => tag, StringComparer.Ordinal)),
                ["preview"] = item.m_hPreviewFile.ToString(), ["visibility"] = item.m_eVisibility.ToString(),
                ["dependencies"] = new JArray(ids), ["updated"] = item.m_rtimeUpdated };
            var valid = !item.m_bBanned && !item.m_bTagsTruncated && item.m_eVisibility == ERemoteStoragePublishedFileVisibility.k_ERemoteStoragePublishedFileVisibilityPublic && ids.Contains(Keel);
            // Steam may briefly return the previous revision after accepting an upload.
            if (before != null && valid && item.m_rtimeUpdated <= (uint)before["updated"]!) { nextRead = clock.Elapsed.TotalSeconds + 3; return; }
            var receipt = before == null ? "before.json" : "after.json";
            Record(receipt, listing);
            if (!valid) throw new IOException("Expected the public Commander item with Keel and a readable listing. See " + receipt + ".");
            if (before == null) {
                before = listing;
                if (mode == "dry-run") Finish("dry-run", "Verified the existing item and release; no Steam write.");
                else Submit();
            } else {
                var previous = (JObject)before.DeepClone(); previous["updated"] = item.m_rtimeUpdated;
                if (description != null) {
                    if (item.m_rgchDescription.Replace("\r\n", "\n").TrimEnd('\n') != description || (string?)listing["preview"] == "0")
                        throw new IOException("Steam has not confirmed the requested description and preview. Inspect the receipts.");
                    previous["description"] = item.m_rgchDescription; previous["preview"] = listing["preview"]!.DeepClone();
                }
                if (tags != null) {
                    if (!JToken.DeepEquals(listing["tags"], new JArray(tags)))
                        throw new IOException("Steam has not confirmed the requested tags. Inspect the receipts.");
                    previous["tags"] = listing["tags"]!.DeepClone();
                }
                if (!JToken.DeepEquals(previous, listing)) throw new IOException("The Workshop listing changed; inspect the before and after receipts.");
                Finish("verified", "Steam accepted the content update; the item timestamp advanced and its listing matches.");
            }
        } catch (Exception e) { Fail(e); }
        finally { SteamUGC.ReleaseQueryUGCRequest(query); query = UGCQueryHandle_t.Invalid; }
    }

    private void Submit()
    {
        if (File.Exists(Path.Combine(run, "cancel"))) throw new IOException("Publisher cancelled.");
        var handle = SteamUGC.StartItemUpdate(new AppId_t(App), new PublishedFileId_t(Item));
        // Match Sea Power's native uploader when handing a Proton path to Steam.
        if (handle == UGCUpdateHandle_t.Invalid || !SteamUGC.SetItemContent(handle, content.Replace('\\', '/'))) throw new IOException("Steam refused the release folder.");
        if (description != null && (!SteamUGC.SetItemDescription(handle, description) ||
            !SteamUGC.SetItemPreview(handle, Path.Combine(content, "preview.jpg").Replace('\\', '/'))))
            throw new IOException("Steam refused the listing description or preview image.");
        if (tags != null && !SteamUGC.SetItemTags(handle, tags, false))
            throw new IOException("Steam refused the listing tags.");
        uploadResult = CallResult<SubmitItemUpdateResult_t>.Create(OnSubmit);
        Record("submitting.json", new JObject { ["item"] = Item });
        submitted = true; deadline = clock.Elapsed.TotalSeconds + 900;
        var call = SteamUGC.SubmitItemUpdate(handle, notes);
        if (call == SteamAPICall_t.Invalid) throw new IOException("No Steam submission handle.");
        uploadResult.Set(call);
    }

    private void OnSubmit(SubmitItemUpdateResult_t result, bool ioFailure)
    {
        if (finished) return;
        try {
            if (ioFailure || result.m_nPublishedFileId.m_PublishedFileId != Item || result.m_eResult != EResult.k_EResultOK)
                throw new IOException("Steam submission not confirmed: " + result.m_eResult);
            accepted = true; deadline = clock.Elapsed.TotalSeconds + 90;
            Record("accepted.json", new JObject { ["item"] = Item, ["needs_agreement"] = result.m_bUserNeedsToAcceptWorkshopLegalAgreement });
            if (result.m_bUserNeedsToAcceptWorkshopLegalAgreement) throw new IOException("Review the Workshop legal agreement in Steam.");
        } catch (Exception e) { Fail(e); }
    }
}
