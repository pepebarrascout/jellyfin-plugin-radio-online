using System;
using System.Collections.Generic;
using System.Globalization;
using Jellyfin.Plugin.RadioOnline.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.RadioOnline;

/// <summary>
/// Main entry point for the Jellyfin Radio Online plugin.
/// Provides automated online radio streaming to Icecast servers with
/// weekly playlist scheduling capabilities.
/// </summary>
public class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    /// <summary>
    /// The unique identifier for this plugin.
    /// </summary>
    public static readonly Guid PluginGuid = new("d6a5ecc8-0481-4ca4-b03a-1fb8595ef8e6");

    /// <summary>
    /// Singleton instance of the plugin for access by services.
    /// </summary>
    public static Plugin? Instance { get; private set; }

    /// <summary>
    /// Initializes a new instance of the <see cref="Plugin"/> class.
    /// </summary>
    /// <param name="applicationPaths">The application paths service.</param>
    /// <param name="xmlSerializer">The XML serialization service.</param>
    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
        : base(applicationPaths, xmlSerializer)
    {
        Instance = this;
    }

    /// <inheritdoc />
    public override string Name => "Radio Online";

    /// <inheritdoc />
    public override Guid Id => PluginGuid;

    /// <inheritdoc />
    public override string Description =>
        "Automated online radio plugin that streams audio to Icecast servers " +
        "with weekly playlist scheduling. Supports m4a and ogg audio formats.";



    /// <summary>
    /// Gets the plugin web pages (configuration dashboard).
    /// Two resources are exposed:
    ///  - "Radio Online": the HTML page, linked from the plugin details card
    ///    (must be first: the web client's findBestConfigurationPage picks the
    ///    first entry returned for the plugin).
    ///  - "radioonline.config.js": the page controller ES module. Jellyfin web
    ///    10.9+/12.x no longer executes inline &lt;script&gt; blocks in plugin pages
    ///    (no global jQuery), so config.html references this module through
    ///    data-controller="__plugin/radioonline.config.js" and the client
    ///    imports it from GET /web/ConfigurationPage?name=radioonline.config.js.
    /// </summary>
    /// <returns>An enumerable of plugin page info objects.</returns>
    public IEnumerable<PluginPageInfo> GetPages()
    {
        return
        [
            new PluginPageInfo
            {
                Name = Name,
                EmbeddedResourcePath = string.Format(
                    CultureInfo.InvariantCulture,
                    "{0}.Configuration.config.html",
                    GetType().Namespace),
            },
            new PluginPageInfo
            {
                Name = "radioonline.config.js",
                EmbeddedResourcePath = string.Format(
                    CultureInfo.InvariantCulture,
                    "{0}.Configuration.config.js",
                    GetType().Namespace),
            },
        ];
    }
}
